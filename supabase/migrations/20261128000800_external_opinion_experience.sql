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
