-- =============================================================================
-- Business rules enforced in the database (not just in the frontend).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Role helpers (private schema, not exposed through the API)
-- -----------------------------------------------------------------------------
create or replace function private.current_role_of_user()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.profiles where id = (select auth.uid());
$$;

create or replace function private.is_moderator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select role in ('moderator', 'admin') from public.profiles where id = (select auth.uid())),
    false
  );
$$;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select role = 'admin' from public.profiles where id = (select auth.uid())),
    false
  );
$$;

grant usage on schema private to anon, authenticated;
revoke all on all functions in schema private from public;
grant execute on function private.is_moderator() to anon, authenticated;
grant execute on function private.is_admin() to anon, authenticated;
grant execute on function private.current_role_of_user() to authenticated;

-- Public wrapper so the frontend can show admin navigation. Authorization is
-- still enforced by RLS; this only answers "am I staff?" for the caller.
create or replace function public.my_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_role_of_user(), 'student'::public.app_role);
$$;

-- -----------------------------------------------------------------------------
-- Profiles: created automatically for every auth user; verification flags are
-- copied from auth.users and cannot be changed by the user.
-- -----------------------------------------------------------------------------
create or replace function private.sync_profile_verification(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed boolean;
  v_domain text;
  v_university uuid;
begin
  select lower(email), email_confirmed_at is not null
    into v_email, v_confirmed
    from auth.users where id = p_user_id;

  v_domain := split_part(coalesce(v_email, ''), '@', 2);
  if v_confirmed and v_domain <> '' then
    select u.id into v_university
      from public.universities u
     where exists (
       select 1 from unnest(u.email_domains) d
        where v_domain = lower(d) or v_domain like '%.' || lower(d)
     )
     limit 1;
  end if;

  update public.profiles
     set email_verified = coalesce(v_confirmed, false),
         verified_university_id = v_university,
         university_id = coalesce(university_id, v_university)
   where id = p_user_id;
end;
$$;

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requested text := new.raw_user_meta_data ->> 'username';
  v_username text;
begin
  if v_requested ~ '^[A-Za-z0-9_]{3,24}$'
     and not exists (select 1 from public.profiles where lower(username) = lower(v_requested)) then
    v_username := v_requested;
  else
    v_username := 'student_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;

  insert into public.profiles (id, username) values (new.id, v_username)
  on conflict (id) do nothing;
  perform private.sync_profile_verification(new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

create or replace function private.handle_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email
     or new.email_confirmed_at is distinct from old.email_confirmed_at then
    perform private.sync_profile_verification(new.id);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_updated
  after update on auth.users
  for each row execute function private.handle_auth_user_updated();

-- Users may edit their own profile, but never their role or verification flags.
create or replace function private.profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.email_verified is distinct from old.email_verified
       or new.verified_university_id is distinct from old.verified_university_id then
      raise exception 'Verification status is managed by the system' using errcode = '42501';
    end if;
    if new.role is distinct from old.role and not private.is_admin() then
      raise exception 'Only administrators can change roles' using errcode = '42501';
    end if;
    if new.role is distinct from old.role and new.id = (select auth.uid()) then
      raise exception 'Administrators cannot change their own role' using errcode = '42501';
    end if;
  end if;
  new.bio := nullif(btrim(regexp_replace(coalesce(new.bio, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  new.major := nullif(btrim(coalesce(new.major, '')), '');
  return new;
end;
$$;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.profiles_guard();

-- Account deletion: removes the auth user; profile, reviews, votes, bookmarks
-- and reports cascade.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = v_uid;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- -----------------------------------------------------------------------------
-- Reviews: validation, sanitisation, immutability of ownership, rate limiting
-- -----------------------------------------------------------------------------
create or replace function private.clean_text(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  -- Strip control characters (keep \n and \t) and surrounding whitespace.
  select btrim(regexp_replace(coalesce(p, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
$$;

create or replace function private.contains_personal_info(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p, '') ~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'          -- email address
      or coalesce(p, '') ~ '(\+?1[ .-]?)?\(?[0-9]{3}\)?[ .-][0-9]{3}[ .-][0-9]{4}'; -- phone number
$$;

create or replace function private.reviews_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_key text;
  v_allowed text[] := array['know_before', 'assignments_exams', 'teaching', 'time_spent', 'advice'];
  v_recent integer;
  v_clean jsonb := '{}'::jsonb;
  v_val text;
begin
  -- Ownership and moderation fields are protected for ordinary users.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.user_id is distinct from (select auth.uid()) then
        raise exception 'Reviews must be submitted as yourself' using errcode = '42501';
      end if;
      if new.status <> 'published' then
        raise exception 'New reviews are always published' using errcode = '42501';
      end if;
      -- Rate limit: at most 5 new reviews per hour per user.
      select count(*) into v_recent from public.reviews
       where user_id = new.user_id and created_at > now() - interval '1 hour';
      if v_recent >= 5 then
        raise exception 'You are submitting reviews too quickly. Please try again later.'
          using errcode = 'P0001', hint = 'rate_limited';
      end if;
      new.created_at := now();
    else
      if not private.is_moderator() then
        if new.user_id is distinct from old.user_id
           or new.course_id is distinct from old.course_id
           or new.status is distinct from old.status
           or new.created_at is distinct from old.created_at then
          raise exception 'This field cannot be changed' using errcode = '42501';
        end if;
      elsif new.user_id is distinct from old.user_id or new.course_id is distinct from old.course_id then
        raise exception 'Review ownership cannot be changed' using errcode = '42501';
      end if;
      if (select auth.uid()) = old.user_id and (
           new.body is distinct from old.body
        or new.overall_rating is distinct from old.overall_rating
        or new.difficulty_rating is distinct from old.difficulty_rating
        or new.workload_rating is distinct from old.workload_rating
        or new.prompt_responses is distinct from old.prompt_responses) then
        new.edited_at := now();
      end if;
    end if;
  end if;

  -- Sanitise free text.
  new.body := private.clean_text(new.body);
  for v_key, v_val in select key, value #>> '{}' from jsonb_each(coalesce(new.prompt_responses, '{}'::jsonb)) loop
    if not (v_key = any (v_allowed)) then
      raise exception 'Unknown review prompt: %', v_key using errcode = '22023';
    end if;
    v_val := private.clean_text(v_val);
    if char_length(v_val) > 1500 then
      raise exception 'Prompt answers are limited to 1500 characters' using errcode = '22001';
    end if;
    if v_val <> '' then
      v_clean := v_clean || jsonb_build_object(v_key, v_val);
    end if;
  end loop;
  new.prompt_responses := v_clean;

  if private.contains_personal_info(new.body) or private.contains_personal_info(v_clean::text) then
    raise exception 'Please remove email addresses or phone numbers from your review.'
      using errcode = '22023', hint = 'personal_information';
  end if;

  -- Teaching quality only makes sense when the professor is known.
  if new.professor_id is null then
    new.teaching_quality_rating := null;
    new.would_take_again := null;
  end if;

  -- Terms in the future cannot be reviewed.
  if exists (
    select 1 from public.academic_terms t
     where t.id = new.term_id
       and make_date(t.year, case t.quarter when 'winter' then 1 when 'spring' then 3
                                         when 'summer' then 6 else 9 end, 1) > current_date
  ) then
    raise exception 'You cannot review a term that has not started yet' using errcode = '22023';
  end if;

  return new;
end;
$$;
create trigger reviews_before_write before insert or update on public.reviews
  for each row execute function private.reviews_before_write();

-- Tag limit: at most 5 tags per review; only the review owner may tag it.
create or replace function private.review_tags_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.review_tag_assignments where review_id = new.review_id) >= 5 then
    raise exception 'A review can have at most 5 tags' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger review_tags_guard before insert on public.review_tag_assignments
  for each row execute function private.review_tags_guard();

-- Votes: no voting on your own review, simple rate limiting.
create or replace function private.review_votes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent integer;
begin
  if exists (select 1 from public.reviews r where r.id = new.review_id and r.user_id = new.user_id) then
    raise exception 'You cannot vote on your own review' using errcode = '42501';
  end if;
  if not exists (select 1 from public.reviews r where r.id = new.review_id and r.status = 'published') then
    raise exception 'This review is not available for voting' using errcode = '42501';
  end if;
  select count(*) into v_recent from public.review_votes
   where user_id = new.user_id and updated_at > now() - interval '1 minute';
  if v_recent >= 30 then
    raise exception 'You are voting too quickly. Please slow down.' using errcode = 'P0001', hint = 'rate_limited';
  end if;
  if tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id or new.review_id is distinct from old.review_id) then
    raise exception 'Vote ownership cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger review_votes_guard before insert or update on public.review_votes
  for each row execute function private.review_votes_guard();

-- Reports: rate limit and no self-reports.
create or replace function private.reports_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and tg_op = 'INSERT' then
    if new.status <> 'open' then
      raise exception 'New reports are always open' using errcode = '42501';
    end if;
    if (select count(*) from public.reports where reporter_id = new.reporter_id
         and created_at > now() - interval '1 hour') >= 10 then
      raise exception 'Too many reports in a short time. Please try again later.' using errcode = 'P0001';
    end if;
  end if;
  new.details := nullif(private.clean_text(new.details), '');
  return new;
end;
$$;
create trigger reports_guard before insert or update on public.reports
  for each row execute function private.reports_guard();

create or replace function private.content_requests_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and not private.is_moderator() then
    if tg_op = 'INSERT' and new.status <> 'pending' then
      raise exception 'New requests are always pending' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' and (select count(*) from public.content_requests
         where requester_id = new.requester_id and created_at > now() - interval '1 day') >= 10 then
      raise exception 'You have reached the daily request limit.' using errcode = 'P0001';
    end if;
  end if;
  new.details := private.clean_text(new.details);
  new.professor_name := nullif(private.clean_text(new.professor_name), '');
  return new;
end;
$$;
create trigger content_requests_guard before insert or update on public.content_requests
  for each row execute function private.content_requests_guard();

-- -----------------------------------------------------------------------------
-- Moderation RPCs (moderators / admins only). Each writes an audit row.
-- -----------------------------------------------------------------------------
create or replace function public.moderate_review(p_review_id uuid, p_action text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.review_status;
begin
  if not private.is_moderator() then
    raise exception 'Moderator access required' using errcode = '42501';
  end if;
  v_status := case p_action
    when 'hide_review' then 'hidden'
    when 'restore_review' then 'published'
    when 'remove_review' then 'removed'
  end;
  if v_status is null then
    raise exception 'Unknown moderation action %', p_action using errcode = '22023';
  end if;
  update public.reviews set status = v_status where id = p_review_id;
  if not found then
    raise exception 'Review not found' using errcode = 'P0002';
  end if;
  insert into public.moderation_actions (moderator_id, review_id, action, note)
  values ((select auth.uid()), p_review_id, p_action, p_note);
  -- Hiding or removing a review settles its open reports.
  if v_status <> 'published' then
    update public.reports
       set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid())
     where review_id = p_review_id and status = 'open';
  end if;
end;
$$;

create or replace function public.resolve_report(p_report_id uuid, p_dismiss boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_review uuid;
begin
  if not private.is_moderator() then
    raise exception 'Moderator access required' using errcode = '42501';
  end if;
  update public.reports
     set status = case when p_dismiss then 'dismissed'::public.report_status else 'resolved'::public.report_status end,
         resolved_at = now(), resolved_by = (select auth.uid())
   where id = p_report_id
  returning review_id into v_review;
  if v_review is null then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  insert into public.moderation_actions (moderator_id, review_id, report_id, action, note)
  values ((select auth.uid()), v_review, p_report_id,
          case when p_dismiss then 'dismiss_report' else 'resolve_report' end, p_note);
end;
$$;

create or replace function public.review_content_request(p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then
    raise exception 'Moderator access required' using errcode = '42501';
  end if;
  update public.content_requests
     set status = case when p_approve then 'approved'::public.request_status else 'rejected'::public.request_status end,
         resolution_note = p_note, reviewed_by = (select auth.uid()), reviewed_at = now()
   where id = p_request_id;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  insert into public.moderation_actions (moderator_id, request_id, action, note)
  values ((select auth.uid()), p_request_id,
          case when p_approve then 'approve_request' else 'reject_request' end, p_note);
end;
$$;

create or replace function public.set_user_role(p_user_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'Administrators cannot change their own role' using errcode = '42501';
  end if;
  update public.profiles set role = p_role where id = p_user_id;
  insert into public.moderation_actions (moderator_id, action, note)
  values ((select auth.uid()), 'change_role', p_user_id::text || ' -> ' || p_role::text);
end;
$$;

revoke all on function public.moderate_review(uuid, text, text) from public, anon;
revoke all on function public.resolve_report(uuid, boolean, text) from public, anon;
revoke all on function public.review_content_request(uuid, boolean, text) from public, anon;
revoke all on function public.set_user_role(uuid, public.app_role) from public, anon;
grant execute on function public.moderate_review(uuid, text, text) to authenticated;
grant execute on function public.resolve_report(uuid, boolean, text) to authenticated;
grant execute on function public.review_content_request(uuid, boolean, text) to authenticated;
grant execute on function public.set_user_role(uuid, public.app_role) to authenticated;

-- -----------------------------------------------------------------------------
-- Academic terms helper: get-or-create a term (used by the review form; terms
-- are reference data so any signed-in user may ensure one exists).
-- -----------------------------------------------------------------------------
create or replace function public.ensure_term(p_year integer, p_quarter public.quarter)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null and current_user in ('anon', 'authenticated') then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_year < 1965 or p_year > extract(year from current_date)::integer then
    raise exception 'Invalid year' using errcode = '22023';
  end if;
  insert into public.academic_terms (year, quarter) values (p_year, p_quarter)
  on conflict (year, quarter) do nothing;
  select id into v_id from public.academic_terms where year = p_year and quarter = p_quarter;
  return v_id;
end;
$$;
revoke all on function public.ensure_term(integer, public.quarter) from public, anon;
grant execute on function public.ensure_term(integer, public.quarter) to authenticated;
