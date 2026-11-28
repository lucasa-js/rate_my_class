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
