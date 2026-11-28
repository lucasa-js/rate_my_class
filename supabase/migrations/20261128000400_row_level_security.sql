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
