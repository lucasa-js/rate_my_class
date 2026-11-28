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
