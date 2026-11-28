-- =============================================================================
-- RateMyCourse: core relational schema
-- -----------------------------------------------------------------------------
-- Design notes
--  * Every table is keyed by uuid (except small lookup tables).
--  * Catalogue data (universities, departments, courses, prerequisites,
--    cross-listings, catalogue versions) is kept separate from teaching data
--    (professors, academic terms, course offerings) and from user content
--    (profiles, reviews, votes, bookmarks, reports).
--  * Aggregate ratings are NEVER stored. They are derived from reviews by the
--    views and functions in the next migration.
--  * Courses are never hard-deleted by the importer, so reviews survive
--    catalogue changes. Each import records a content-hashed version row.
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- Private schema for helper functions that should not be exposed via the API.
create schema if not exists private;

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------
create type public.course_level as enum ('lower_division', 'upper_division', 'graduate');
create type public.quarter as enum ('winter', 'spring', 'summer', 'fall');
create type public.tri_state as enum ('yes', 'no', 'na');
create type public.app_role as enum ('student', 'moderator', 'admin');
create type public.review_status as enum ('published', 'hidden', 'removed');
create type public.report_reason as enum (
  'spam', 'harassment', 'offensive_language', 'personal_information',
  'irrelevant', 'suspected_fake'
);
create type public.report_status as enum ('open', 'resolved', 'dismissed');
create type public.request_kind as enum ('course', 'professor', 'offering', 'correction');
create type public.request_status as enum ('pending', 'approved', 'rejected');
create type public.offering_source as enum ('schedule_of_classes', 'admin', 'student_request');
create type public.grade_received as enum (
  'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F',
  'P', 'NP', 'S', 'U', 'W'
);
create type public.prerequisite_kind as enum ('prerequisite', 'corequisite', 'recommended', 'concurrent');

-- -----------------------------------------------------------------------------
-- Shared trigger: maintain updated_at
-- -----------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Normalise course codes for search: "I&C SCI 46" -> "ICSCI46", "cs 161" -> "CS161".
create or replace function public.normalize_code(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g');
$$;

-- -----------------------------------------------------------------------------
-- Universities and departments
-- -----------------------------------------------------------------------------
create table public.universities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  short_name text not null,
  -- Email domains whose verified owners receive the "verified student email" badge.
  email_domains text[] not null default '{}',
  website_url text,
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete restrict,
  code text not null,                       -- official code, e.g. "I&C SCI"
  name text not null,                       -- e.g. "Information and Computer Science"
  -- Common student abbreviations, e.g. {"ICS"} or {"CS"}. Used by search.
  aliases text[] not null default '{}',
  catalogue_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (university_id, code)
);
create index departments_university_idx on public.departments (university_id);
create trigger departments_touch before update on public.departments
  for each row execute function private.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Courses (current catalogue state) + version history
-- -----------------------------------------------------------------------------
create table public.courses (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete restrict,
  department_id uuid not null references public.departments (id) on delete restrict,
  course_number text not null,              -- e.g. "161", "45C", "H32", "260P"
  course_number_int integer,                -- numeric part for sorting, e.g. 161
  code text not null,                       -- official, e.g. "COMPSCI 161"
  code_normalized text not null,            -- e.g. "COMPSCI161"
  -- Space-separated normalised search keys, including department aliases:
  -- " COMPSCI161 CS161 ". Maintained by trigger.
  search_keys text not null default '',
  title text not null,
  description text,
  units_min numeric(4, 1),
  units_max numeric(4, 1),
  level public.course_level not null,
  prerequisite_text text,
  -- Boolean prerequisite tree preserving AND / OR structure, e.g.
  -- {"and": [{"course": "I&C SCI 46", "min_grade": "C"}, {"or": [...]}]}
  prerequisite_tree jsonb,
  corequisite_text text,
  concurrent_text text,
  restrictions text,
  same_as_text text,
  overlaps_text text,
  repeatability text,
  grading_option text,
  ge_text text,
  catalogue_year text not null,             -- year of the latest catalogue this course appeared in
  first_catalogue_year text not null,
  catalogue_url text,
  is_active boolean not null default true,  -- false once dropped from the catalogue
  search_document tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, course_number),
  check (units_min is null or units_min >= 0),
  check (units_max is null or units_min is null or units_max >= units_min),
  check (catalogue_year ~ '^[0-9]{4}-[0-9]{2}$')
);
create index courses_department_idx on public.courses (department_id);
create index courses_university_idx on public.courses (university_id);
create index courses_code_normalized_idx on public.courses (code_normalized);
create index courses_search_keys_trgm on public.courses using gin (search_keys extensions.gin_trgm_ops);
create index courses_title_trgm on public.courses using gin (title extensions.gin_trgm_ops);
create index courses_search_document_idx on public.courses using gin (search_document);
create index courses_level_idx on public.courses (level);

create or replace function private.courses_derive_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_dept public.departments;
  v_num text := public.normalize_code(new.course_number);
  v_alias text;
  v_keys text;
begin
  select * into v_dept from public.departments where id = new.department_id;
  new.university_id := v_dept.university_id;
  new.code := v_dept.code || ' ' || new.course_number;
  new.code_normalized := public.normalize_code(v_dept.code) || v_num;
  new.course_number_int := nullif(regexp_replace(new.course_number, '[^0-9]', '', 'g'), '')::integer;
  v_keys := ' ' || new.code_normalized || ' ';
  foreach v_alias in array coalesce(v_dept.aliases, '{}') loop
    v_keys := v_keys || public.normalize_code(v_alias) || v_num || ' ';
  end loop;
  new.search_keys := v_keys;
  new.search_document :=
    setweight(to_tsvector('english', coalesce(new.code, '') || ' ' || array_to_string(v_dept.aliases, ' ')), 'A')
    || setweight(to_tsvector('english', coalesce(new.title, '')), 'A')
    || setweight(to_tsvector('english', coalesce(new.description, '')), 'C');
  return new;
end;
$$;

create trigger courses_derive before insert or update on public.courses
  for each row execute function private.courses_derive_fields();
create trigger courses_touch before update on public.courses
  for each row execute function private.touch_updated_at();

-- When a department's code or aliases change, refresh its courses' search keys.
create or replace function private.departments_refresh_courses()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.code is distinct from old.code or new.aliases is distinct from old.aliases then
    update public.courses set updated_at = now() where department_id = new.id;
  end if;
  return new;
end;
$$;
create trigger departments_refresh_courses after update on public.departments
  for each row execute function private.departments_refresh_courses();

create table public.catalogue_import_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  catalogue_year text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  courses_inserted integer not null default 0,
  courses_updated integer not null default 0,
  courses_unchanged integer not null default 0,
  courses_deactivated integer not null default 0,
  notes jsonb not null default '{}'::jsonb
);

create table public.course_catalogue_versions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  catalogue_year text not null,
  content_hash text not null,
  data jsonb not null,                      -- the raw record as scraped
  import_run_id uuid references public.catalogue_import_runs (id) on delete set null,
  imported_at timestamptz not null default now(),
  unique (course_id, catalogue_year, content_hash)
);
create index course_catalogue_versions_course_idx on public.course_catalogue_versions (course_id, imported_at desc);

-- Flattened prerequisite edges, used for clickable links and future graph features.
-- The authoritative AND/OR structure lives in courses.prerequisite_tree.
create table public.course_prerequisites (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  kind public.prerequisite_kind not null default 'prerequisite',
  required_code text not null,              -- e.g. "I&C SCI 46" or "MATH 2B"
  required_code_normalized text not null,
  required_course_id uuid references public.courses (id) on delete set null,
  min_grade text,
  unique (course_id, kind, required_code_normalized)
);
create index course_prerequisites_course_idx on public.course_prerequisites (course_id);
create index course_prerequisites_required_idx on public.course_prerequisites (required_course_id);
create index course_prerequisites_required_code_idx on public.course_prerequisites (required_code_normalized);

create table public.course_cross_listings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  cross_listed_code text not null,
  cross_listed_code_normalized text not null,
  cross_listed_course_id uuid references public.courses (id) on delete set null,
  unique (course_id, cross_listed_code_normalized)
);
create index course_cross_listings_course_idx on public.course_cross_listings (course_id);
create index course_cross_listings_target_idx on public.course_cross_listings (cross_listed_course_id);

-- -----------------------------------------------------------------------------
-- Teaching data: professors, terms, offerings (separate from catalogue)
-- -----------------------------------------------------------------------------
create table public.professors (
  id uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete restrict,
  name text not null check (char_length(name) between 2 and 120),
  -- Stable identifier from the data source (e.g. UCInetID from the Schedule of
  -- Classes). Null for professors entered by administrators.
  external_id text,
  department_name text,
  title text,
  -- Name variants as printed in the Schedule of Classes, e.g. {"PATTIS, R."}.
  name_variants text[] not null default '{}',
  source text not null default 'admin' check (source in ('schedule_of_classes', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (university_id, external_id)
);
create index professors_university_idx on public.professors (university_id);
create index professors_name_trgm on public.professors using gin (name extensions.gin_trgm_ops);
create trigger professors_touch before update on public.professors
  for each row execute function private.touch_updated_at();

create table public.academic_terms (
  id uuid primary key default gen_random_uuid(),
  year integer not null check (year between 1965 and 2100),  -- calendar year the quarter starts in
  quarter public.quarter not null,
  -- Academic year start: Fall 2025 -> 2025 (2025-26); Winter 2026 -> 2025.
  academic_year_start integer generated always as (
    case when quarter = 'fall' then year else year - 1 end
  ) stored,
  sort_key integer generated always as (
    year * 10 + case quarter when 'winter' then 1 when 'spring' then 2 when 'summer' then 3 else 4 end
  ) stored,
  label text generated always as (
    case quarter when 'winter' then 'Winter ' when 'spring' then 'Spring '
                 when 'summer' then 'Summer ' else 'Fall ' end || year::text
  ) stored,
  unique (year, quarter)
);
create index academic_terms_sort_idx on public.academic_terms (sort_key desc);

create table public.course_offerings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  professor_id uuid not null references public.professors (id) on delete cascade,
  term_id uuid not null references public.academic_terms (id) on delete restrict,
  source public.offering_source not null default 'admin',
  created_at timestamptz not null default now(),
  unique (course_id, professor_id, term_id)
);
create index course_offerings_professor_idx on public.course_offerings (professor_id);
create index course_offerings_term_idx on public.course_offerings (term_id);

-- -----------------------------------------------------------------------------
-- Users
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  avatar_url text,
  university_id uuid references public.universities (id) on delete set null,
  major text check (major is null or char_length(major) <= 80),
  graduation_year integer check (graduation_year is null or graduation_year between 1960 and 2100),
  bio text check (bio is null or char_length(bio) <= 500),
  role public.app_role not null default 'student',
  -- Maintained only by the auth trigger, never by the user.
  email_verified boolean not null default false,
  -- University whose email domain the user verified ownership of. This proves
  -- ownership of the address, NOT enrollment or completion of any course.
  verified_university_id uuid references public.universities (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (username ~ '^[A-Za-z0-9_]{3,24}$')
);
create unique index profiles_username_lower_idx on public.profiles (lower(username));
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Reviews
-- -----------------------------------------------------------------------------
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  professor_id uuid references public.professors (id) on delete set null,  -- null = unknown professor
  term_id uuid not null references public.academic_terms (id) on delete restrict,
  user_id uuid not null references public.profiles (id) on delete cascade,

  overall_rating smallint not null check (overall_rating between 1 and 5),
  difficulty_rating smallint not null check (difficulty_rating between 1 and 5),
  workload_rating smallint not null check (workload_rating between 1 and 5),
  organization_rating smallint check (organization_rating between 1 and 5),
  content_rating smallint check (content_rating between 1 and 5),
  usefulness_rating smallint check (usefulness_rating between 1 and 5),
  grading_fairness_rating smallint check (grading_fairness_rating between 1 and 5),
  enjoyability_rating smallint check (enjoyability_rating between 1 and 5),
  teaching_quality_rating smallint check (teaching_quality_rating between 1 and 5),

  hours_per_week numeric(4, 1) check (hours_per_week is null or hours_per_week between 0 and 80),
  would_recommend public.tri_state,
  would_take_again public.tri_state,          -- with the same professor
  attendance_mandatory public.tri_state,
  lectures_recorded public.tri_state,
  curve_applied public.tri_state,
  group_project public.tri_state,
  extra_prior_knowledge public.tri_state,     -- needed knowledge beyond listed prereqs
  grade_received public.grade_received,       -- optional, self-reported

  body text not null default '' check (char_length(body) <= 5000),
  -- Answers to optional guided prompts: {"know_before": "...", "advice": "..."}
  prompt_responses jsonb not null default '{}'::jsonb check (jsonb_typeof(prompt_responses) = 'object'),
  is_anonymous boolean not null default false,
  status public.review_status not null default 'published',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz
);
-- One review per user per course, professor and term (a retake in another term is allowed).
create unique index reviews_one_per_offering_idx
  on public.reviews (user_id, course_id, professor_id, term_id) nulls not distinct;
create index reviews_course_idx on public.reviews (course_id, status, created_at desc);
create index reviews_course_professor_idx on public.reviews (course_id, professor_id) where status = 'published';
create index reviews_professor_idx on public.reviews (professor_id);
create index reviews_term_idx on public.reviews (term_id);
create index reviews_user_idx on public.reviews (user_id, created_at desc);
create trigger reviews_touch before update on public.reviews
  for each row execute function private.touch_updated_at();

create table public.review_tags (
  id smallint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  label text not null unique,
  sort_order smallint not null default 0
);

create table public.review_tag_assignments (
  review_id uuid not null references public.reviews (id) on delete cascade,
  tag_id smallint not null references public.review_tags (id) on delete cascade,
  primary key (review_id, tag_id)
);
create index review_tag_assignments_tag_idx on public.review_tag_assignments (tag_id);

create table public.review_votes (
  review_id uuid not null references public.reviews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (review_id, user_id)            -- one vote per user per review
);
create index review_votes_user_idx on public.review_votes (user_id, updated_at desc);
create trigger review_votes_touch before update on public.review_votes
  for each row execute function private.touch_updated_at();

create table public.bookmarks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, course_id)
);
create index bookmarks_course_idx on public.bookmarks (course_id);

-- -----------------------------------------------------------------------------
-- Moderation
-- -----------------------------------------------------------------------------
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.reviews (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reason public.report_reason not null,
  details text check (details is null or char_length(details) <= 1000),
  status public.report_status not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  unique (review_id, reporter_id)
);
create index reports_status_idx on public.reports (status, created_at desc);

create table public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid references public.profiles (id) on delete set null,
  review_id uuid references public.reviews (id) on delete set null,
  report_id uuid references public.reports (id) on delete set null,
  request_id uuid,
  action text not null check (action in (
    'hide_review', 'restore_review', 'remove_review', 'resolve_report',
    'dismiss_report', 'approve_request', 'reject_request', 'change_role'
  )),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index moderation_actions_created_idx on public.moderation_actions (created_at desc);

-- Requests from students for missing courses / professors / offerings / corrections.
create table public.content_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  kind public.request_kind not null,
  course_id uuid references public.courses (id) on delete set null,
  professor_name text check (professor_name is null or char_length(professor_name) between 2 and 120),
  term_label text check (term_label is null or char_length(term_label) <= 40),
  details text not null check (char_length(details) between 3 and 1000),
  status public.request_status not null default 'pending',
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index content_requests_status_idx on public.content_requests (status, created_at desc);
alter table public.moderation_actions
  add constraint moderation_actions_request_fk foreign key (request_id)
  references public.content_requests (id) on delete set null;

-- -----------------------------------------------------------------------------
-- Opinions imported from outside sources (e.g. student-compiled documents or
-- Discord threads). These are NOT reviews by RateMyCourse users, carry no
-- ratings, and never affect any aggregate. Each row keeps its source.
-- -----------------------------------------------------------------------------
create table public.external_opinion_sources (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null,
  file_name text,
  imported_at timestamptz not null default now()
);

create table public.external_opinions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.external_opinion_sources (id) on delete cascade,
  course_id uuid references public.courses (id) on delete set null,
  course_code_raw text not null,
  professor_id uuid references public.professors (id) on delete set null,
  professor_name_raw text,
  term_raw text,
  body text not null check (char_length(body) between 1 and 8000),
  position integer not null,               -- order within the source document
  content_hash text not null,
  created_at timestamptz not null default now(),
  unique (source_id, content_hash)
);
create index external_opinions_course_idx on public.external_opinions (course_id);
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
-- =============================================================================
-- Derived data: every rating, percentage and vote count below is computed from
-- individual rows at query time. Nothing here is a manually maintained total.
--
-- Conventions
--  * Only reviews with status = 'published' count.
--  * Averages ignore NULLs (an unanswered question is never treated as 0).
--  * Percentages for Yes/No questions use only Yes and No answers as the
--    denominator; "Not applicable / unsure" answers are reported separately.
--  * Course-level averages weight every review equally (they are NOT averages
--    of per-professor averages).
--  * Reviews with an unknown professor count toward course-wide statistics
--    only, never toward any professor-specific statistic.
--  * Votes never affect rating averages.
-- =============================================================================

-- Minimum number of self-reported grades before any grade breakdown is shown.
create or replace function public.grade_privacy_threshold()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;

-- -----------------------------------------------------------------------------
-- Review helpfulness (votes)
-- -----------------------------------------------------------------------------
create view public.review_helpfulness
with (security_invoker = false) as
select r.id as review_id,
       count(v.*) filter (where v.value = 1)::integer as upvotes,
       count(v.*) filter (where v.value = -1)::integer as downvotes,
       coalesce(sum(v.value), 0)::integer as score
  from public.reviews r
  left join public.review_votes v on v.review_id = r.id
 where r.status = 'published'
 group by r.id;

-- -----------------------------------------------------------------------------
-- Public review feed. Hides the author of anonymous reviews: user id, username
-- and avatar are NULL whenever is_anonymous is true. Private emails are never
-- part of any view.
-- -----------------------------------------------------------------------------
create view public.review_feed
with (security_invoker = false) as
select r.id,
       r.course_id,
       c.code as course_code,
       c.title as course_title,
       r.professor_id,
       p.name as professor_name,
       r.term_id,
       t.label as term_label,
       t.year as term_year,
       t.quarter as term_quarter,
       t.academic_year_start,
       t.sort_key as term_sort_key,
       r.overall_rating, r.difficulty_rating, r.workload_rating, r.organization_rating,
       r.content_rating, r.usefulness_rating, r.grading_fairness_rating,
       r.enjoyability_rating, r.teaching_quality_rating,
       r.hours_per_week, r.would_recommend, r.would_take_again, r.attendance_mandatory,
       r.lectures_recorded, r.curve_applied, r.group_project, r.extra_prior_knowledge,
       r.body, r.prompt_responses,
       r.is_anonymous,
       case when r.is_anonymous then null else r.user_id end as author_id,
       case when r.is_anonymous then null else pr.username end as author_username,
       case when r.is_anonymous then null else pr.avatar_url end as author_avatar_url,
       (pr.verified_university_id is not null) as author_has_verified_school_email,
       (r.user_id = (select auth.uid())) as is_mine,
       (select v.value from public.review_votes v
         where v.review_id = r.id and v.user_id = (select auth.uid())) as my_vote,
       coalesce(h.upvotes, 0) as upvotes,
       coalesce(h.downvotes, 0) as downvotes,
       coalesce(h.score, 0) as helpfulness_score,
       coalesce((
         select array_agg(tg.slug order by tg.sort_order)
           from public.review_tag_assignments ta
           join public.review_tags tg on tg.id = ta.tag_id
          where ta.review_id = r.id
       ), '{}') as tag_slugs,
       r.created_at,
       r.edited_at
  from public.reviews r
  join public.courses c on c.id = r.course_id
  join public.academic_terms t on t.id = r.term_id
  join public.profiles pr on pr.id = r.user_id
  left join public.professors p on p.id = r.professor_id
  left join public.review_helpfulness h on h.review_id = r.id
 where r.status = 'published';

-- -----------------------------------------------------------------------------
-- Course rating summary (all professors, every review weighted equally)
-- -----------------------------------------------------------------------------
create view public.course_rating_summary
with (security_invoker = false) as
select c.id as course_id,
       count(r.id)::integer as review_count,
       round(avg(r.overall_rating), 2) as avg_overall,
       round(avg(r.difficulty_rating), 2) as avg_difficulty,
       round(avg(r.workload_rating), 2) as avg_workload,
       round(avg(r.organization_rating), 2) as avg_organization,
       round(avg(r.content_rating), 2) as avg_content,
       round(avg(r.usefulness_rating), 2) as avg_usefulness,
       round(avg(r.grading_fairness_rating), 2) as avg_grading_fairness,
       round(avg(r.enjoyability_rating), 2) as avg_enjoyability,
       round(avg(r.teaching_quality_rating), 2) as avg_teaching_quality,
       round(avg(r.hours_per_week), 1) as avg_hours_per_week,
       count(r.hours_per_week)::integer as hours_response_count,
       count(r.id) filter (where r.would_recommend = 'yes')::integer as recommend_yes,
       count(r.id) filter (where r.would_recommend in ('yes', 'no'))::integer as recommend_answered,
       round(100.0 * count(r.id) filter (where r.would_recommend = 'yes')
             / nullif(count(r.id) filter (where r.would_recommend in ('yes', 'no')), 0), 0) as recommend_pct,
       max(r.created_at) as last_reviewed_at
  from public.courses c
  left join public.reviews r on r.course_id = c.id and r.status = 'published'
 group by c.id;

-- -----------------------------------------------------------------------------
-- Professor-specific summary for one course. Only reviews of that professor
-- teaching THAT course are used; unknown-professor reviews are excluded.
-- -----------------------------------------------------------------------------
create view public.course_professor_summary
with (security_invoker = false) as
select r.course_id,
       r.professor_id,
       p.name as professor_name,
       count(r.id)::integer as review_count,
       round(avg(r.overall_rating), 2) as avg_overall,
       round(avg(r.difficulty_rating), 2) as avg_difficulty,
       round(avg(r.workload_rating), 2) as avg_workload,
       round(avg(r.teaching_quality_rating), 2) as avg_teaching_quality,
       round(avg(r.grading_fairness_rating), 2) as avg_grading_fairness,
       round(avg(r.hours_per_week), 1) as avg_hours_per_week,
       round(100.0 * count(r.id) filter (where r.would_recommend = 'yes')
             / nullif(count(r.id) filter (where r.would_recommend in ('yes', 'no')), 0), 0) as recommend_pct,
       count(r.id) filter (where r.would_recommend in ('yes', 'no'))::integer as recommend_answered,
       round(100.0 * count(r.id) filter (where r.would_take_again = 'yes')
             / nullif(count(r.id) filter (where r.would_take_again in ('yes', 'no')), 0), 0) as take_again_pct,
       count(r.id) filter (where r.would_take_again in ('yes', 'no'))::integer as take_again_answered,
       max(t.sort_key) as latest_term_sort_key,
       max(r.created_at) as last_reviewed_at
  from public.reviews r
  join public.professors p on p.id = r.professor_id
  join public.academic_terms t on t.id = r.term_id
 where r.status = 'published' and r.professor_id is not null
 group by r.course_id, r.professor_id, p.name;

-- Overall-rating histogram per course (1..5, zero-filled).
create view public.course_rating_distribution
with (security_invoker = false) as
select c.id as course_id,
       s.rating::smallint as rating,
       count(r.id)::integer as review_count
  from public.courses c
 cross join generate_series(1, 5) as s(rating)
  left join public.reviews r
    on r.course_id = c.id and r.status = 'published' and r.overall_rating = s.rating
 group by c.id, s.rating;

-- How often each tag was selected per course.
create view public.course_tag_counts
with (security_invoker = false) as
select r.course_id,
       tg.id as tag_id,
       tg.slug,
       tg.label,
       count(*)::integer as times_selected
  from public.reviews r
  join public.review_tag_assignments ta on ta.review_id = r.id
  join public.review_tags tg on tg.id = ta.tag_id
 where r.status = 'published'
 group by r.course_id, tg.id, tg.slug, tg.label;

-- Professors known to have taught each course (official offerings) together
-- with professors who appear in reviews of that course.
create view public.course_professors
with (security_invoker = false) as
select x.course_id, x.professor_id, p.name as professor_name,
       max(x.latest_sort_key) as latest_term_sort_key,
       bool_or(x.from_offerings) as from_schedule
  from (
    select o.course_id, o.professor_id, t.sort_key as latest_sort_key, true as from_offerings
      from public.course_offerings o join public.academic_terms t on t.id = o.term_id
    union all
    select r.course_id, r.professor_id, t.sort_key, false
      from public.reviews r join public.academic_terms t on t.id = r.term_id
     where r.professor_id is not null and r.status = 'published'
  ) x
  join public.professors p on p.id = x.professor_id
 group by x.course_id, x.professor_id, p.name;

-- Card-ready course listing.
create view public.course_cards
with (security_invoker = false) as
select c.id,
       c.code,
       c.course_number,
       c.course_number_int,
       c.title,
       c.level,
       c.units_min,
       c.units_max,
       c.is_active,
       c.catalogue_year,
       d.id as department_id,
       d.code as department_code,
       d.name as department_name,
       u.slug as university_slug,
       s.review_count,
       s.avg_overall,
       s.avg_difficulty,
       s.avg_workload,
       s.avg_hours_per_week,
       s.recommend_pct,
       s.last_reviewed_at,
       coalesce((
         select array_agg(tc.label order by tc.times_selected desc, tc.label)
           from (select * from public.course_tag_counts tc0
                  where tc0.course_id = c.id
                  order by tc0.times_selected desc, tc0.label limit 3) tc
       ), '{}') as top_tags
  from public.courses c
  join public.departments d on d.id = c.department_id
  join public.universities u on u.id = c.university_id
  join public.course_rating_summary s on s.course_id = c.id;

-- Public profile information (never includes email).
create view public.public_profiles
with (security_invoker = false) as
select p.id, p.username, p.avatar_url, p.major, p.graduation_year, p.bio,
       p.university_id, un.short_name as university_short_name,
       p.verified_university_id is not null as has_verified_school_email,
       vu.short_name as verified_university_short_name,
       p.role, p.created_at,
       (select count(*) from public.reviews r
         where r.user_id = p.id and r.status = 'published' and not r.is_anonymous)::integer as public_review_count,
       (select coalesce(sum(v.value) filter (where v.value = 1), 0)
          from public.review_votes v join public.reviews r on r.id = v.review_id
         where r.user_id = p.id and r.status = 'published')::integer as helpful_votes_received
  from public.profiles p
  left join public.universities un on un.id = p.university_id
  left join public.universities vu on vu.id = p.verified_university_id;

-- -----------------------------------------------------------------------------
-- course_stats(): full statistics for a course with optional filters
-- (professor, term, academic year, quarter, date range). Used by the course
-- page so every filter recomputes from individual reviews.
-- -----------------------------------------------------------------------------
create or replace function public.course_stats(
  p_course_id uuid,
  p_professor_id uuid default null,
  p_term_id uuid default null,
  p_academic_year_start integer default null,
  p_quarter public.quarter default null,
  p_from date default null,
  p_to date default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with f as (
    select r.*
      from public.reviews r
      join public.academic_terms t on t.id = r.term_id
     where r.course_id = p_course_id
       and r.status = 'published'
       and (p_professor_id is null or r.professor_id = p_professor_id)
       and (p_term_id is null or r.term_id = p_term_id)
       and (p_academic_year_start is null or t.academic_year_start = p_academic_year_start)
       and (p_quarter is null or t.quarter = p_quarter)
       and (p_from is null or r.created_at >= p_from)
       and (p_to is null or r.created_at < p_to + 1)
  ),
  tri as (
    select q.question,
           count(*) filter (where q.answer = 'yes')::integer as yes,
           count(*) filter (where q.answer = 'no')::integer as no,
           count(*) filter (where q.answer = 'na')::integer as na
      from f
     cross join lateral (values
       ('would_recommend', f.would_recommend),
       ('would_take_again', f.would_take_again),
       ('attendance_mandatory', f.attendance_mandatory),
       ('lectures_recorded', f.lectures_recorded),
       ('curve_applied', f.curve_applied),
       ('group_project', f.group_project),
       ('extra_prior_knowledge', f.extra_prior_knowledge)
     ) as q(question, answer)
     where q.answer is not null
     group by q.question
  ),
  grades as (
    select f.grade_received::text as grade, count(*)::integer as n
      from f where f.grade_received is not null
     group by f.grade_received
  )
  select jsonb_build_object(
    'review_count', (select count(*) from f),
    'averages', jsonb_build_object(
      'overall', (select round(avg(overall_rating), 2) from f),
      'difficulty', (select round(avg(difficulty_rating), 2) from f),
      'workload', (select round(avg(workload_rating), 2) from f),
      'organization', (select round(avg(organization_rating), 2) from f),
      'content', (select round(avg(content_rating), 2) from f),
      'usefulness', (select round(avg(usefulness_rating), 2) from f),
      'grading_fairness', (select round(avg(grading_fairness_rating), 2) from f),
      'enjoyability', (select round(avg(enjoyability_rating), 2) from f),
      'teaching_quality', (select round(avg(teaching_quality_rating), 2) from f
                            where professor_id is not null)
    ),
    'response_counts', jsonb_build_object(
      'organization', (select count(organization_rating) from f),
      'content', (select count(content_rating) from f),
      'usefulness', (select count(usefulness_rating) from f),
      'grading_fairness', (select count(grading_fairness_rating) from f),
      'enjoyability', (select count(enjoyability_rating) from f),
      'teaching_quality', (select count(teaching_quality_rating) from f where professor_id is not null),
      'hours_per_week', (select count(hours_per_week) from f)
    ),
    'avg_hours_per_week', (select round(avg(hours_per_week), 1) from f),
    'distribution', (
      select jsonb_agg(jsonb_build_object('rating', s.n, 'count',
               (select count(*) from f where f.overall_rating = s.n)) order by s.n)
        from generate_series(1, 5) s(n)
    ),
    'difficulty_distribution', (
      select jsonb_agg(jsonb_build_object('rating', s.n, 'count',
               (select count(*) from f where f.difficulty_rating = s.n)) order by s.n)
        from generate_series(1, 5) s(n)
    ),
    'yes_no', coalesce((
      select jsonb_object_agg(question, jsonb_build_object(
               'yes', yes, 'no', no, 'na', na,
               'pct_yes', case when yes + no > 0 then round(100.0 * yes / (yes + no)) end))
        from tri
    ), '{}'::jsonb),
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('slug', tg.slug, 'label', tg.label, 'count', x.n)
                       order by x.n desc, tg.label)
        from (select ta.tag_id, count(*) as n
                from f join public.review_tag_assignments ta on ta.review_id = f.id
               group by ta.tag_id) x
        join public.review_tags tg on tg.id = x.tag_id
    ), '[]'::jsonb),
    -- Self-reported grades are only revealed once enough were submitted.
    'grade_reports', (select coalesce(sum(n), 0) from grades),
    'grade_threshold', public.grade_privacy_threshold(),
    'grades', case
      when (select coalesce(sum(n), 0) from grades) >= public.grade_privacy_threshold()
      then (select jsonb_object_agg(grade, n) from grades)
      else null
    end,
    'first_review_at', (select min(created_at) from f),
    'last_review_at', (select max(created_at) from f)
  );
$$;
grant execute on function public.course_stats(uuid, uuid, uuid, integer, public.quarter, date, date) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Search
-- -----------------------------------------------------------------------------
-- Expand student shorthand into search keys using department aliases:
-- "CS 161" / "cs161" / "COMPSCI 161" -> "COMPSCI161" or "CS161" (both indexed).
create or replace function public.search_courses(
  p_query text default null,
  p_department_ids uuid[] default null,
  p_levels public.course_level[] default null,
  p_professor_id uuid default null,
  p_min_overall numeric default null,
  p_max_difficulty numeric default null,
  p_min_difficulty numeric default null,
  p_max_workload numeric default null,
  p_units numeric default null,
  p_min_reviews integer default null,
  p_tag_slugs text[] default null,
  p_only_rated boolean default false,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid, code text, course_number text, title text, level public.course_level,
  units_min numeric, units_max numeric, department_id uuid, department_code text,
  department_name text, review_count integer, avg_overall numeric, avg_difficulty numeric,
  avg_workload numeric, avg_hours_per_week numeric, recommend_pct numeric,
  top_tags text[], relevance real, total_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with q as (
    select nullif(btrim(coalesce(p_query, '')), '') as raw,
           public.normalize_code(p_query) as norm
  ),
  base as (
    select cc.*,
           case
             when q.raw is null then 0::real
             when c.search_keys like '% ' || q.norm || ' %' then 10::real            -- exact code
             when q.norm <> '' and c.search_keys like '% ' || q.norm || '%' then 6::real  -- code prefix
             when c.title ilike q.raw || '%' then 4::real
             else greatest(
               extensions.similarity(c.title, q.raw),
               ts_rank(c.search_document, websearch_to_tsquery('english', q.raw)),
               coalesce((select max(extensions.similarity(p.name, q.raw))
                           from public.course_professors cp
                           join public.professors p on p.id = cp.professor_id
                          where cp.course_id = c.id), 0)
             )::real
           end as relevance
      from public.course_cards cc
      join public.courses c on c.id = cc.id
     cross join q
     where cc.is_active
       and (q.raw is null
            or (q.norm <> '' and c.search_keys like '% ' || q.norm || '%')
            or c.search_document @@ websearch_to_tsquery('english', q.raw)
            or c.title ilike '%' || q.raw || '%'
            or extensions.similarity(c.title, q.raw) > 0.3
            or exists (select 1 from public.course_professors cp
                         join public.professors p on p.id = cp.professor_id
                        where cp.course_id = c.id
                          and (p.name ilike '%' || q.raw || '%' or extensions.similarity(p.name, q.raw) > 0.4)))
       and (p_department_ids is null or cc.department_id = any (p_department_ids))
       and (p_levels is null or cc.level = any (p_levels))
       and (p_professor_id is null or exists (
             select 1 from public.course_professors cp
              where cp.course_id = cc.id and cp.professor_id = p_professor_id))
       and (p_min_overall is null or cc.avg_overall >= p_min_overall)
       and (p_max_difficulty is null or cc.avg_difficulty <= p_max_difficulty)
       and (p_min_difficulty is null or cc.avg_difficulty >= p_min_difficulty)
       and (p_max_workload is null or cc.avg_workload <= p_max_workload)
       and (p_units is null or p_units between cc.units_min and coalesce(cc.units_max, cc.units_min))
       and (p_min_reviews is null or cc.review_count >= p_min_reviews)
       and (not coalesce(p_only_rated, false) or cc.review_count > 0)
       and (p_tag_slugs is null or exists (
             select 1 from public.course_tag_counts t
              where t.course_id = cc.id and t.slug = any (p_tag_slugs)))
  )
  select b.id, b.code, b.course_number, b.title, b.level, b.units_min, b.units_max,
         b.department_id, b.department_code, b.department_name, b.review_count,
         b.avg_overall, b.avg_difficulty, b.avg_workload, b.avg_hours_per_week,
         b.recommend_pct, b.top_tags, b.relevance,
         count(*) over () as total_count
    from base b
   order by
     case when p_sort = 'relevance' then b.relevance end desc nulls last,
     case when p_sort = 'highest_rated' then b.avg_overall end desc nulls last,
     case when p_sort = 'lowest_rated' then b.avg_overall end asc nulls last,
     case when p_sort = 'easiest' then b.avg_difficulty end asc nulls last,
     case when p_sort = 'hardest' then b.avg_difficulty end desc nulls last,
     case when p_sort = 'lightest_workload' then b.avg_workload end asc nulls last,
     case when p_sort = 'heaviest_workload' then b.avg_workload end desc nulls last,
     case when p_sort = 'most_reviewed' then b.review_count end desc nulls last,
     case when p_sort = 'alphabetical' then b.title end asc,
     b.department_code asc,
     (select c2.course_number_int from public.courses c2 where c2.id = b.id) asc nulls last,
     b.course_number asc
   limit least(greatest(coalesce(p_limit, 24), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;
grant execute on function public.search_courses(text, uuid[], public.course_level[], uuid, numeric, numeric, numeric, numeric, numeric, integer, text[], boolean, text, integer, integer) to anon, authenticated;

-- Autocomplete: up to 8 courses and 5 professors.
create or replace function public.autocomplete(p_query text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with q as (select btrim(coalesce(p_query, '')) as raw, public.normalize_code(p_query) as norm)
  select jsonb_build_object(
    'courses', coalesce((
      select jsonb_agg(x) from (
        select c.id, c.code, c.title,
               (select review_count from public.course_rating_summary s where s.course_id = c.id) as review_count
          from public.courses c, q
         where c.is_active and char_length(q.raw) >= 1
           and ((q.norm <> '' and c.search_keys like '% ' || q.norm || '%')
                or c.title ilike '%' || q.raw || '%'
                or (char_length(q.raw) >= 3 and c.search_document @@ websearch_to_tsquery('english', q.raw)))
         order by (c.search_keys like '% ' || q.norm || ' %') desc,
                  (q.norm <> '' and c.search_keys like '% ' || q.norm || '%') desc,
                  c.course_number_int nulls last, c.code
         limit 8
      ) x
    ), '[]'::jsonb),
    'professors', coalesce((
      select jsonb_agg(y) from (
        select p.id, p.name,
               (select count(distinct o.course_id) from public.course_offerings o where o.professor_id = p.id) as course_count
          from public.professors p, q
         where char_length(q.raw) >= 2
           and (p.name ilike '%' || q.raw || '%' or extensions.similarity(p.name, q.raw) > 0.45)
         order by extensions.similarity(p.name, q.raw) desc, p.name
         limit 5
      ) y
    ), '[]'::jsonb)
  );
$$;
grant execute on function public.autocomplete(text) to anon, authenticated;

-- Courses that a professor taught, with that professor's per-course stats.
create or replace function public.professor_courses(p_professor_id uuid)
returns table (
  course_id uuid, code text, title text, terms_taught integer, latest_term text,
  review_count integer, avg_overall numeric, avg_difficulty numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.code, c.title,
         (select count(*) from public.course_offerings o where o.course_id = c.id and o.professor_id = p_professor_id)::integer,
         (select t.label from public.course_offerings o join public.academic_terms t on t.id = o.term_id
           where o.course_id = c.id and o.professor_id = p_professor_id order by t.sort_key desc limit 1),
         coalesce(s.review_count, 0), s.avg_overall, s.avg_difficulty
    from public.course_professors cp
    join public.courses c on c.id = cp.course_id
    left join public.course_professor_summary s on s.course_id = c.id and s.professor_id = p_professor_id
   where cp.professor_id = p_professor_id
   order by c.code;
$$;
grant execute on function public.professor_courses(uuid) to anon, authenticated;

-- Homepage highlights (minimum review counts keep tiny samples off the lists).
create or replace function public.home_highlights()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'popular', coalesce((select jsonb_agg(x) from (
        select * from public.course_cards where is_active and review_count > 0
         order by review_count desc, avg_overall desc nulls last limit 6) x), '[]'::jsonb),
    'recently_reviewed', coalesce((select jsonb_agg(x) from (
        select * from public.course_cards where is_active and last_reviewed_at is not null
         order by last_reviewed_at desc limit 6) x), '[]'::jsonb),
    'highest_rated', coalesce((select jsonb_agg(x) from (
        select * from public.course_cards where is_active and review_count >= 3
         order by avg_overall desc, review_count desc limit 6) x), '[]'::jsonb),
    'most_challenging', coalesce((select jsonb_agg(x) from (
        select * from public.course_cards where is_active and review_count >= 3
         order by avg_difficulty desc, review_count desc limit 6) x), '[]'::jsonb),
    'totals', jsonb_build_object(
        'courses', (select count(*) from public.courses where is_active),
        'reviews', (select count(*) from public.reviews where status = 'published'),
        'professors', (select count(*) from public.professors))
  );
$$;
grant execute on function public.home_highlights() to anon, authenticated;
-- =============================================================================
-- Row Level Security. Enabled on every table in the public schema.
-- Reads of public reference data are open; writes are restricted to owners
-- or staff. Reviews are read publicly ONLY through public.review_feed, which
-- hides anonymous authors; the base table is visible to its author and staff.
-- =============================================================================

alter table public.universities enable row level security;
alter table public.departments enable row level security;
alter table public.courses enable row level security;
alter table public.catalogue_import_runs enable row level security;
alter table public.course_catalogue_versions enable row level security;
alter table public.course_prerequisites enable row level security;
alter table public.course_cross_listings enable row level security;
alter table public.professors enable row level security;
alter table public.academic_terms enable row level security;
alter table public.course_offerings enable row level security;
alter table public.profiles enable row level security;
alter table public.reviews enable row level security;
alter table public.review_tags enable row level security;
alter table public.review_tag_assignments enable row level security;
alter table public.review_votes enable row level security;
alter table public.bookmarks enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_actions enable row level security;
alter table public.content_requests enable row level security;
alter table public.external_opinion_sources enable row level security;
alter table public.external_opinions enable row level security;

-- ---------------------------------------------------------------- reference data
create policy "public read" on public.universities for select to anon, authenticated using (true);
create policy "admin write" on public.universities for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.departments for select to anon, authenticated using (true);
create policy "admin write" on public.departments for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.courses for select to anon, authenticated using (true);
create policy "admin write" on public.courses for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.course_prerequisites for select to anon, authenticated using (true);
create policy "admin write" on public.course_prerequisites for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.course_cross_listings for select to anon, authenticated using (true);
create policy "admin write" on public.course_cross_listings for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.course_catalogue_versions for select to anon, authenticated using (true);

create policy "staff read" on public.catalogue_import_runs for select to authenticated
  using ((select private.is_moderator()));

create policy "public read" on public.professors for select to anon, authenticated using (true);
create policy "admin write" on public.professors for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.academic_terms for select to anon, authenticated using (true);
create policy "admin write" on public.academic_terms for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.course_offerings for select to anon, authenticated using (true);
create policy "admin write" on public.course_offerings for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.review_tags for select to anon, authenticated using (true);
create policy "admin write" on public.review_tags for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "public read" on public.external_opinion_sources for select to anon, authenticated using (true);
create policy "public read" on public.external_opinions for select to anon, authenticated using (true);
create policy "admin write" on public.external_opinions for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------- profiles
-- Profiles contain no email or other private data (see public_profiles view),
-- so they may be read publicly. Only the owner can update their row.
create policy "public read" on public.profiles for select to anon, authenticated using (true);
create policy "owner update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "admin update" on public.profiles for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------- reviews
create policy "author or staff read" on public.reviews for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_moderator()));
create policy "author insert" on public.reviews for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "author update" on public.reviews for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "author delete" on public.reviews for delete to authenticated
  using (user_id = (select auth.uid()));
create policy "staff delete" on public.reviews for delete to authenticated
  using ((select private.is_admin()));

-- Tag assignments are public (they carry no identity) but only the review
-- author may add or remove them.
create policy "public read" on public.review_tag_assignments for select to anon, authenticated using (true);
create policy "author insert" on public.review_tag_assignments for insert to authenticated
  with check (exists (select 1 from public.reviews r
                       where r.id = review_id and r.user_id = (select auth.uid())));
create policy "author delete" on public.review_tag_assignments for delete to authenticated
  using (exists (select 1 from public.reviews r
                  where r.id = review_id and r.user_id = (select auth.uid())));

-- ---------------------------------------------------------------- votes
-- Individual votes are private: totals are exposed through review_helpfulness.
create policy "own votes read" on public.review_votes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own votes insert" on public.review_votes for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "own votes update" on public.review_votes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own votes delete" on public.review_votes for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- bookmarks
create policy "own bookmarks" on public.bookmarks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- reports
create policy "reporter insert" on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));
create policy "reporter or staff read" on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select private.is_moderator()));
create policy "staff update" on public.reports for update to authenticated
  using ((select private.is_moderator())) with check ((select private.is_moderator()));

create policy "staff read" on public.moderation_actions for select to authenticated
  using ((select private.is_moderator()));

-- ---------------------------------------------------------------- requests
create policy "requester insert" on public.content_requests for insert to authenticated
  with check (requester_id = (select auth.uid()));
create policy "requester or staff read" on public.content_requests for select to authenticated
  using (requester_id = (select auth.uid()) or (select private.is_moderator()));
create policy "staff update" on public.content_requests for update to authenticated
  using ((select private.is_moderator())) with check ((select private.is_moderator()));

-- ---------------------------------------------------------------- privileges
-- Tighten default grants: anon never writes; nobody but service_role touches
-- import bookkeeping directly.
revoke insert, update, delete on all tables in schema public from anon;
revoke insert, update, delete on public.catalogue_import_runs, public.course_catalogue_versions,
  public.moderation_actions, public.external_opinion_sources from authenticated;
-- Reviews may not be inserted with a forged status/created_at; the trigger
-- enforces that, and the column list below keeps internal columns read-only.
revoke update on public.reviews from authenticated;
grant update (professor_id, term_id, overall_rating, difficulty_rating, workload_rating,
  organization_rating, content_rating, usefulness_rating, grading_fairness_rating,
  enjoyability_rating, teaching_quality_rating, hours_per_week, would_recommend,
  would_take_again, attendance_mandatory, lectures_recorded, curve_applied, group_project,
  extra_prior_knowledge, grade_received, body, prompt_responses, is_anonymous)
  on public.reviews to authenticated;
revoke update on public.profiles from authenticated;
grant update (username, avatar_url, university_id, major, graduation_year, bio)
  on public.profiles to authenticated;
-- Admins change roles through set_user_role(); the column grant above leaves
-- role and verification columns unwritable from the API for everyone.
-- =============================================================================
-- Idempotent import functions used by the Python data pipeline.
-- Executable by service_role only (the pipeline runs on a trusted machine with
-- the service-role key; the browser never sees that key).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- import_catalogue(payload)
--
-- payload = {
--   "university": {"slug": "uci", "name": "...", "short_name": "UCI", "email_domains": ["uci.edu"]},
--   "catalogue_year": "2026-27",
--   "source": "https://catalogue.uci.edu/allcourses/",
--   "departments": [{
--      "code": "COMPSCI", "name": "Computer Science", "aliases": ["CS"],
--      "catalogue_url": "...",
--      "courses": [{
--         "course_number": "161", "title": "...", "description": "...",
--         "units_min": 4, "units_max": 4, "level": "upper_division",
--         "prerequisite_text": "...", "prerequisite_tree": {...},
--         "corequisite_text": null, "concurrent_text": null, "restrictions": "...",
--         "same_as": ["SWE 141"], "same_as_text": "...", "overlaps_text": null,
--         "repeatability": null, "grading_option": null, "ge_text": null,
--         "catalogue_url": "...",
--         "requirements": [{"code": "I&C SCI 46", "kind": "prerequisite", "min_grade": "C"}]
--      }]
--   }]
-- }
--
-- Re-running with the same payload changes nothing (courses_unchanged counts
-- them). Courses are matched by (department, course_number) so reviews stay
-- attached when titles or descriptions change. Courses missing from a
-- department's latest payload are marked inactive, never deleted.
-- -----------------------------------------------------------------------------
create or replace function public.import_catalogue(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_year text := payload ->> 'catalogue_year';
  v_univ uuid;
  v_dept jsonb;
  v_dept_id uuid;
  v_course jsonb;
  v_course_id uuid;
  v_hash text;
  v_record jsonb;
  v_existing_hash text;
  v_inserted int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_deactivated int := 0;
  v_seen uuid[];
  v_req jsonb;
  v_code text;
begin
  if v_year is null or v_year !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'catalogue_year must look like 2026-27';
  end if;

  insert into public.catalogue_import_runs (source, catalogue_year)
  values (coalesce(payload ->> 'source', 'unknown'), v_year)
  returning id into v_run;

  insert into public.universities (slug, name, short_name, email_domains, website_url)
  values (payload #>> '{university,slug}', payload #>> '{university,name}',
          payload #>> '{university,short_name}',
          coalesce(array(select jsonb_array_elements_text(payload #> '{university,email_domains}')), '{}'),
          payload #>> '{university,website_url}')
  on conflict (slug) do update
     set name = excluded.name, short_name = excluded.short_name,
         email_domains = excluded.email_domains,
         website_url = coalesce(excluded.website_url, public.universities.website_url)
  returning id into v_univ;

  for v_dept in select * from jsonb_array_elements(payload -> 'departments') loop
    insert into public.departments (university_id, code, name, aliases, catalogue_url)
    values (v_univ, v_dept ->> 'code', v_dept ->> 'name',
            coalesce(array(select jsonb_array_elements_text(v_dept -> 'aliases')), '{}'),
            v_dept ->> 'catalogue_url')
    on conflict (university_id, code) do update
       set name = excluded.name,
           aliases = excluded.aliases,
           catalogue_url = excluded.catalogue_url
     where (public.departments.name, public.departments.aliases, public.departments.catalogue_url)
           is distinct from (excluded.name, excluded.aliases, excluded.catalogue_url)
    returning id into v_dept_id;
    if v_dept_id is null then
      select id into v_dept_id from public.departments
       where university_id = v_univ and code = v_dept ->> 'code';
    end if;

    v_seen := '{}';
    for v_course in select * from jsonb_array_elements(v_dept -> 'courses') loop
      -- Hash only the catalogue content (not volatile metadata).
      v_record := v_course - 'scraped_at';
      v_hash := md5(v_record::text);

      select c.id into v_course_id from public.courses c
       where c.department_id = v_dept_id and c.course_number = v_course ->> 'course_number';

      if v_course_id is null then
        insert into public.courses (
          university_id, department_id, course_number, code, code_normalized, title, description,
          units_min, units_max, level, prerequisite_text, prerequisite_tree, corequisite_text,
          concurrent_text, restrictions, same_as_text, overlaps_text, repeatability,
          grading_option, ge_text, catalogue_year, first_catalogue_year, catalogue_url, is_active)
        values (
          v_univ, v_dept_id, v_course ->> 'course_number', '', '', v_course ->> 'title',
          v_course ->> 'description', (v_course ->> 'units_min')::numeric,
          (v_course ->> 'units_max')::numeric, (v_course ->> 'level')::public.course_level,
          v_course ->> 'prerequisite_text', v_course -> 'prerequisite_tree',
          v_course ->> 'corequisite_text', v_course ->> 'concurrent_text',
          v_course ->> 'restrictions', v_course ->> 'same_as_text', v_course ->> 'overlaps_text',
          v_course ->> 'repeatability', v_course ->> 'grading_option', v_course ->> 'ge_text',
          v_year, v_year, v_course ->> 'catalogue_url', true)
        returning id into v_course_id;
        v_inserted := v_inserted + 1;
      else
        select content_hash into v_existing_hash from public.course_catalogue_versions
         where course_id = v_course_id order by imported_at desc, id desc limit 1;
        if v_existing_hash is not distinct from v_hash then
          v_unchanged := v_unchanged + 1;
          -- Still record that the course appears in this catalogue year.
          update public.courses set catalogue_year = v_year, is_active = true
           where id = v_course_id and (catalogue_year < v_year or not is_active);
        else
          update public.courses set
            title = v_course ->> 'title',
            description = v_course ->> 'description',
            units_min = (v_course ->> 'units_min')::numeric,
            units_max = (v_course ->> 'units_max')::numeric,
            level = (v_course ->> 'level')::public.course_level,
            prerequisite_text = v_course ->> 'prerequisite_text',
            prerequisite_tree = v_course -> 'prerequisite_tree',
            corequisite_text = v_course ->> 'corequisite_text',
            concurrent_text = v_course ->> 'concurrent_text',
            restrictions = v_course ->> 'restrictions',
            same_as_text = v_course ->> 'same_as_text',
            overlaps_text = v_course ->> 'overlaps_text',
            repeatability = v_course ->> 'repeatability',
            grading_option = v_course ->> 'grading_option',
            ge_text = v_course ->> 'ge_text',
            catalogue_url = v_course ->> 'catalogue_url',
            catalogue_year = greatest(catalogue_year, v_year),
            is_active = true
          where id = v_course_id;
          v_updated := v_updated + 1;
        end if;
      end if;
      v_seen := v_seen || v_course_id;

      insert into public.course_catalogue_versions (course_id, catalogue_year, content_hash, data, import_run_id)
      values (v_course_id, v_year, v_hash, v_record, v_run)
      on conflict (course_id, catalogue_year, content_hash) do nothing;

      -- Rebuild requirement edges and cross-listings for this course.
      delete from public.course_prerequisites where course_id = v_course_id;
      for v_req in select * from jsonb_array_elements(coalesce(v_course -> 'requirements', '[]'::jsonb)) loop
        insert into public.course_prerequisites (course_id, kind, required_code, required_code_normalized, min_grade)
        values (v_course_id, (v_req ->> 'kind')::public.prerequisite_kind, v_req ->> 'code',
                public.normalize_code(v_req ->> 'code'), v_req ->> 'min_grade')
        on conflict (course_id, kind, required_code_normalized) do nothing;
      end loop;
      delete from public.course_cross_listings where course_id = v_course_id;
      for v_code in select jsonb_array_elements_text(coalesce(v_course -> 'same_as', '[]'::jsonb)) loop
        insert into public.course_cross_listings (course_id, cross_listed_code, cross_listed_code_normalized)
        values (v_course_id, v_code, public.normalize_code(v_code))
        on conflict do nothing;
      end loop;
    end loop;

    -- Courses that disappeared from this department's catalogue.
    with gone as (
      update public.courses set is_active = false
       where department_id = v_dept_id and is_active and not (id = any (v_seen))
      returning 1
    ) select v_deactivated + count(*) into v_deactivated from gone;
  end loop;

  -- Resolve requirement / cross-listing codes to course ids (any department).
  update public.course_prerequisites p
     set required_course_id = c.id
    from public.courses c
   where c.code_normalized = p.required_code_normalized
     and p.required_course_id is distinct from c.id;
  update public.course_cross_listings x
     set cross_listed_course_id = c.id
    from public.courses c
   where c.code_normalized = x.cross_listed_code_normalized
     and x.cross_listed_course_id is distinct from c.id;

  update public.catalogue_import_runs
     set status = 'succeeded', finished_at = now(),
         courses_inserted = v_inserted, courses_updated = v_updated,
         courses_unchanged = v_unchanged, courses_deactivated = v_deactivated
   where id = v_run;

  return jsonb_build_object('run_id', v_run, 'inserted', v_inserted, 'updated', v_updated,
                            'unchanged', v_unchanged, 'deactivated', v_deactivated);
end;
$$;

-- -----------------------------------------------------------------------------
-- import_offerings(payload)
--
-- payload = {
--   "university_slug": "uci",
--   "source": "anteater-api (UCI Schedule of Classes)",
--   "instructors": [{
--      "external_id": "pattis", "name": "Richard Pattis", "title": "...",
--      "department": "Computer Science", "name_variants": ["PATTIS, R."],
--      "courses": [{"code": "I&C SCI 33", "terms": [{"year": 2024, "quarter": "fall"}]}]
--   }]
-- }
-- Only courses already in the catalogue are linked; others are counted and
-- skipped. Idempotent through unique constraints.
-- -----------------------------------------------------------------------------
create or replace function public.import_offerings(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_univ uuid;
  v_ins jsonb;
  v_prof uuid;
  v_course jsonb;
  v_course_id uuid;
  v_term jsonb;
  v_term_id uuid;
  v_new_offerings int := 0;
  v_professors int := 0;
  v_skipped_courses int := 0;
  v_count int;
begin
  select id into v_univ from public.universities where slug = payload ->> 'university_slug';
  if v_univ is null then
    raise exception 'Unknown university %', payload ->> 'university_slug';
  end if;

  for v_ins in select * from jsonb_array_elements(payload -> 'instructors') loop
    insert into public.professors (university_id, name, external_id, department_name, title, name_variants, source)
    values (v_univ, v_ins ->> 'name', v_ins ->> 'external_id', v_ins ->> 'department', v_ins ->> 'title',
            coalesce(array(select jsonb_array_elements_text(v_ins -> 'name_variants')), '{}'),
            'schedule_of_classes')
    on conflict (university_id, external_id) do update
       set name = excluded.name, department_name = excluded.department_name,
           title = excluded.title, name_variants = excluded.name_variants
     where (public.professors.name, public.professors.department_name, public.professors.title,
            public.professors.name_variants)
           is distinct from (excluded.name, excluded.department_name, excluded.title, excluded.name_variants)
    returning id into v_prof;
    if v_prof is null then
      select id into v_prof from public.professors
       where university_id = v_univ and external_id = v_ins ->> 'external_id';
    end if;
    v_professors := v_professors + 1;

    for v_course in select * from jsonb_array_elements(coalesce(v_ins -> 'courses', '[]'::jsonb)) loop
      select id into v_course_id from public.courses
       where university_id = v_univ and code_normalized = public.normalize_code(v_course ->> 'code');
      if v_course_id is null then
        v_skipped_courses := v_skipped_courses + 1;
        continue;
      end if;
      for v_term in select * from jsonb_array_elements(coalesce(v_course -> 'terms', '[]'::jsonb)) loop
        insert into public.academic_terms (year, quarter)
        values ((v_term ->> 'year')::int, (v_term ->> 'quarter')::public.quarter)
        on conflict (year, quarter) do nothing;
        select id into v_term_id from public.academic_terms
         where year = (v_term ->> 'year')::int and quarter = (v_term ->> 'quarter')::public.quarter;
        insert into public.course_offerings (course_id, professor_id, term_id, source)
        values (v_course_id, v_prof, v_term_id, 'schedule_of_classes')
        on conflict (course_id, professor_id, term_id) do nothing;
        get diagnostics v_count = row_count;
        v_new_offerings := v_new_offerings + v_count;
      end loop;
    end loop;
  end loop;

  insert into public.catalogue_import_runs (source, catalogue_year, status, finished_at, courses_inserted, notes)
  values (coalesce(payload ->> 'source', 'offerings'), coalesce(payload ->> 'catalogue_year', '0000-00'),
          'succeeded', now(), 0,
          jsonb_build_object('kind', 'offerings', 'professors', v_professors,
                             'new_offerings', v_new_offerings, 'skipped_course_links', v_skipped_courses));

  return jsonb_build_object('professors', v_professors, 'new_offerings', v_new_offerings,
                            'skipped_course_links', v_skipped_courses);
end;
$$;

-- -----------------------------------------------------------------------------
-- import_external_opinions(payload)
--
-- payload = {
--   "source": {"slug": "uci-cs-class-opinions", "name": "...", "description": "...", "file_name": "..."},
--   "opinions": [{"course_code": "CS 161", "professor": "...", "term": "...", "body": "...", "position": 1}]
-- }
-- Opinions are linked to a course when its code is recognised (using the same
-- alias rules as search, e.g. "CS 161" -> COMPSCI 161). They never produce
-- ratings and never count toward any statistic.
-- -----------------------------------------------------------------------------
create or replace function public.import_external_opinions(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source uuid;
  v_op jsonb;
  v_course uuid;
  v_prof uuid;
  v_inserted int := 0;
  v_unlinked int := 0;
  v_count int;
  v_norm text;
begin
  insert into public.external_opinion_sources (slug, name, description, file_name)
  values (payload #>> '{source,slug}', payload #>> '{source,name}',
          payload #>> '{source,description}', payload #>> '{source,file_name}')
  on conflict (slug) do update
     set name = excluded.name, description = excluded.description, file_name = excluded.file_name
  returning id into v_source;

  for v_op in select * from jsonb_array_elements(payload -> 'opinions') loop
    v_norm := public.normalize_code(v_op ->> 'course_code');
    select c.id into v_course from public.courses c
     where c.search_keys like '% ' || v_norm || ' %'
     order by (c.code_normalized = v_norm) desc
     limit 1;
    v_prof := null;
    if nullif(v_op ->> 'professor', '') is not null then
      select p.id into v_prof from public.professors p
       where lower(p.name) = lower(v_op ->> 'professor')
          or exists (select 1 from unnest(p.name_variants) nv where lower(nv) = lower(v_op ->> 'professor'))
       limit 1;
    end if;
    insert into public.external_opinions (source_id, course_id, course_code_raw, professor_id,
                                          professor_name_raw, term_raw, body, position, content_hash)
    values (v_source, v_course, v_op ->> 'course_code', v_prof, nullif(v_op ->> 'professor', ''),
            nullif(v_op ->> 'term', ''), v_op ->> 'body', (v_op ->> 'position')::int,
            md5(coalesce(v_op ->> 'course_code', '') || '|' || (v_op ->> 'body')))
    on conflict (source_id, content_hash) do update
       set course_id = excluded.course_id, professor_id = excluded.professor_id, position = excluded.position;
    get diagnostics v_count = row_count;
    v_inserted := v_inserted + v_count;
    if v_course is null then v_unlinked := v_unlinked + 1; end if;
  end loop;

  return jsonb_build_object('source_id', v_source, 'upserted', v_inserted, 'unlinked', v_unlinked);
end;
$$;

revoke all on function public.import_catalogue(jsonb) from public, anon, authenticated;
revoke all on function public.import_offerings(jsonb) from public, anon, authenticated;
revoke all on function public.import_external_opinions(jsonb) from public, anon, authenticated;
grant execute on function public.import_catalogue(jsonb) to service_role;
grant execute on function public.import_offerings(jsonb) to service_role;
grant execute on function public.import_external_opinions(jsonb) to service_role;
-- =============================================================================
-- Reference data that is not scraped: the university record, the four
-- initial departments' student aliases, and the predefined review tags.
-- Course data itself comes from the catalogue importer.
-- =============================================================================

insert into public.universities (slug, name, short_name, email_domains, website_url)
values ('uci', 'University of California, Irvine', 'UCI', array['uci.edu'], 'https://uci.edu')
on conflict (slug) do nothing;

insert into public.review_tags (slug, label, sort_order) values
  ('heavy-workload', 'Heavy Workload', 1),
  ('easy-a', 'Easy A', 2),
  ('exam-heavy', 'Exam Heavy', 3),
  ('project-heavy', 'Project Heavy', 4),
  ('coding-heavy', 'Coding Heavy', 5),
  ('math-heavy', 'Math Heavy', 6),
  ('theory-heavy', 'Theory Heavy', 7),
  ('reading-heavy', 'Reading Heavy', 8),
  ('lots-of-homework', 'Lots of Homework', 9),
  ('group-projects', 'Group Projects', 10),
  ('strict-grading', 'Strict Grading', 11),
  ('generous-curve', 'Generous Curve', 12),
  ('helpful-tas', 'Helpful TAs', 13),
  ('helpful-office-hours', 'Helpful Office Hours', 14),
  ('attendance-required', 'Attendance Required', 15),
  ('recorded-lectures', 'Recorded Lectures', 16),
  ('useful-for-interviews', 'Useful for Interviews', 17),
  ('useful-for-internships', 'Useful for Internships', 18),
  ('useful-for-future-courses', 'Useful for Future Courses', 19),
  ('requires-self-teaching', 'Requires Self-Teaching', 20),
  ('beginner-friendly', 'Beginner Friendly', 21),
  ('difficult-but-rewarding', 'Difficult but Rewarding', 22),
  ('time-consuming', 'Time-Consuming', 23),
  ('disorganized', 'Disorganized', 24),
  ('well-structured', 'Well Structured', 25)
on conflict (slug) do nothing;

-- Academic terms from Fall 2015 through the current academic year, so the
-- review form always has recent terms even before offerings are imported.
insert into public.academic_terms (year, quarter)
select y, q
  from generate_series(2015, extract(year from current_date)::int) y
 cross join unnest(enum_range(null::public.quarter)) q
 where make_date(y, case q when 'winter' then 1 when 'spring' then 3 when 'summer' then 6 else 9 end, 1)
       <= current_date
on conflict (year, quarter) do nothing;
-- Public avatar bucket. Each user may only write inside a folder named after
-- their own user id: avatars/<uid>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

create policy "avatar public read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'avatars');
create policy "avatar owner insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatar owner update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatar owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
-- Whether an imported opinion's author says they took the course themselves.
-- Taken from the source document's own markings (e.g. colour coding); never inferred.
alter table public.external_opinions
  add column experience text not null default 'unknown'
  check (experience in ('firsthand', 'secondhand', 'unknown'));

create or replace function public.import_external_opinions(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source uuid;
  v_op jsonb;
  v_course uuid;
  v_inserted int := 0;
  v_unlinked int := 0;
  v_count int;
  v_norm text;
begin
  insert into public.external_opinion_sources (slug, name, description, file_name)
  values (payload #>> '{source,slug}', payload #>> '{source,name}',
          payload #>> '{source,description}', payload #>> '{source,file_name}')
  on conflict (slug) do update
     set name = excluded.name, description = excluded.description, file_name = excluded.file_name
  returning id into v_source;

  -- Re-importing a source replaces its opinions, so edits to the parser or
  -- document never leave stale duplicates behind.
  delete from public.external_opinions where source_id = v_source;

  for v_op in select * from jsonb_array_elements(payload -> 'opinions') loop
    v_norm := public.normalize_code(v_op ->> 'course_code');
    select c.id into v_course from public.courses c
     where c.search_keys like '% ' || v_norm || ' %'
     order by (c.code_normalized = v_norm) desc
     limit 1;
    insert into public.external_opinions (source_id, course_id, course_code_raw, professor_id,
                                          professor_name_raw, term_raw, body, position, content_hash, experience)
    values (v_source, v_course, v_op ->> 'course_code', null, nullif(v_op ->> 'professor', ''),
            nullif(v_op ->> 'term', ''), v_op ->> 'body', (v_op ->> 'position')::int,
            md5((v_op ->> 'position') || '|' || coalesce(v_op ->> 'course_code', '') || '|' || (v_op ->> 'body')),
            coalesce(v_op ->> 'experience', 'unknown'))
    on conflict (source_id, content_hash) do nothing;
    get diagnostics v_count = row_count;
    v_inserted := v_inserted + v_count;
    if v_course is null then v_unlinked := v_unlinked + 1; end if;
  end loop;

  return jsonb_build_object('source_id', v_source, 'imported', v_inserted, 'not_linked_to_a_course', v_unlinked);
end;
$$;
revoke all on function public.import_external_opinions(jsonb) from public, anon, authenticated;
grant execute on function public.import_external_opinions(jsonb) to service_role;
