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
