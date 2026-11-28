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
