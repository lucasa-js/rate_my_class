# RateMyCourse

Course reviews for UCI students, starting with four departments: I&C SCI, COMPSCI, IN4MATX and SWE. Students rate a course (and, optionally, the professor they took it with) across nine categories, answer a few yes/no questions, report hours per week and, if they want, their grade. Course pages combine the official catalogue entry, teaching history and those reviews.

> RateMyCourse is an independent student project. It is not affiliated with, sponsored by, or endorsed by the University of California, Irvine.

**Stack:** React 19 + TypeScript + Vite, Tailwind v4, shadcn/ui, Lucide, React Router, TanStack Query · Supabase (Postgres, Auth, Storage, Row Level Security) · Python (requests, BeautifulSoup, pypdf) for the data pipeline · Vercel for hosting.

---

## Contents

1. [Run it locally](#run-it-locally)
2. [Set up a Supabase project](#set-up-a-supabase-project)
3. [Deploy to Vercel](#deploy-to-vercel)
4. [Data pipeline](#data-pipeline)
5. [Tests](#tests)
6. [How the database is organised](#how-the-database-is-organised)
7. [How ratings are calculated](#how-ratings-are-calculated)
8. [Security model](#security-model)
9. [Adding departments or universities](#adding-departments-or-universities)
10. [Assumptions and known limitations](#assumptions-and-known-limitations)

---

## Run it locally

Requirements: Node 20+, Python 3.11+ (only for the data pipeline).

```bash
npm install
cp .env.example .env.local   # then fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev                  # http://localhost:5173
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check and build to `dist/` |
| `npm run typecheck` | `tsc -b` only |
| `npm test` | Run all tests (database tests run against an in-memory Postgres, no Supabase needed) |
| `npm run lint` | oxlint |

Without the two `VITE_` variables the app still renders, but shows a "Supabase is not configured" notice instead of data.

## Set up a Supabase project

1. Create a project at supabase.com. Copy the **Project URL** and the **anon public** key (Project Settings → API) into `.env.local`.
2. Open **SQL Editor** and run these files in order. Each is safe to run again.
   1. `supabase/setup.sql`: every migration in `supabase/migrations/` concatenated (schema, rules, views, RLS, import functions, reference data, avatar bucket).
   2. `supabase/seed/01_catalogue.sql`: the 269 courses scraped from the 2026–27 catalogue.
   3. `supabase/seed/02_offerings.sql`: 245 instructors and 8,955 course offerings (who taught what, when).
   4. `supabase/seed/03_external_opinions.sql`: the opinions taken from the two student-written PDF documents (see [below](#student-written-opinion-documents)).

   If you already ran an older `setup.sql`, run `supabase/updates/01_pdf_opinions.sql` instead of step 4: it adds the newer migration and the opinions in one go.
3. **Authentication → URL Configuration**
   - Site URL: your production URL (for local work, `http://localhost:5173`).
   - Redirect URLs: add `http://localhost:5173/**` and `https://<your-vercel-domain>/**`. The app sends people to `/profile` after confirming their email and to `/reset-password` from the reset email.
4. **Authentication → Providers → Email:** keep "Confirm email" on. The verified UCI badge depends on it.
5. Sign up in the app, then make yourself an admin in the SQL editor:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@uci.edu');
   ```
   After that, roles can be changed from the Admin → Users tab.
6. Optional: Supabase's built-in email sender is heavily rate limited. For real use, set up custom SMTP under Authentication → Emails.

The **service-role key** is only for the Python import scripts (`--apply`). Put it in `.env.local` as `SUPABASE_SERVICE_ROLE_KEY` and never in a `VITE_` variable, the frontend, or the repository.

## Deploy to Vercel

1. Push the repository to GitHub and import it in Vercel. The framework preset is detected from `vercel.json` (Vite, output `dist`).
2. In Project Settings → Environment Variables, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Do **not** add the service-role key.
3. Deploy. `vercel.json` rewrites every non-asset path to `index.html`, so deep links such as `/courses/compsci-161` work on refresh.
4. Add the Vercel domain to Supabase's Site URL and Redirect URLs (step 3 above).

## Data pipeline

All scripts live in `scripts/` and run from the repository root inside a virtualenv:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Every import is **idempotent**: running it again with the same data changes nothing, and running it with new data updates rows in place. Each script can either call Supabase directly (`--apply` or default, needs the service-role key) or write a SQL file (`--sql path.sql`) to paste into the SQL editor.

### 1. Catalogue

```bash
.venv/bin/python scripts/catalogue/scrape_catalogue.py --cache data/raw
.venv/bin/python scripts/catalogue/import_catalogue.py data/catalogue/uci-2026-27.json            # or --sql out.sql
```

The scraper reads the `courseblock` HTML on catalogue.uci.edu (one page per department) and records, for every course: code, number, title, units, description, prerequisite text, restrictions, overlaps, concurrent requirements, repeatability, grading option, GE categories, cross-listings and the official URL. Course level is derived from the number (1–99 lower division, 100–199 upper, 200+ graduate).

Prerequisites are parsed into a tree that keeps the catalogue's exact AND/OR grouping, including minimum grades and notes like "may be taken concurrently". The original text is always stored too, and the course page shows both.

On import, a content hash decides whether a course changed. Each change writes a row to `course_catalogue_versions`, so past catalogue years stay on record. Courses that disappear from a newer catalogue are marked inactive, never deleted, so their reviews remain.

To load a new year: `--year 2027-28 --out data/catalogue/uci-2027-28.json`, then import that file.

### 2. Teaching history (professors and offerings)

```bash
.venv/bin/python scripts/offerings/fetch_offerings.py data/catalogue/uci-2026-27.json
.venv/bin/python scripts/offerings/import_offerings.py data/offerings/uci-offerings.json         # or --sql out.sql
```

Professor data is kept separate from catalogue data. It comes from the [Anteater API](https://docs.icssc.club/docs/developer/anteaterapi), run by ICS Student Council, which republishes UCI's Schedule of Classes history. Instructor email addresses in the API response are dropped. Professors missing from the API can be requested by students in the app and added by admins.

### 3. Student-written opinion documents

```bash
.venv/bin/python scripts/opinions/import_pdf_opinions.py --sql supabase/seed/03_external_opinions.sql
```

The two PDFs (put them in `data/source_pdfs/`, which is gitignored) are informal documents written by UCI students. They are imported as **external opinions**, not reviews:

- Text is copied verbatim, split at the document's own course headings (and bullets, for the Discord document).
- Every opinion shows its source document. They appear in their own labelled section on the course page.
- **No ratings are created from them.** They never count toward averages, percentages, tags or review counts.
- Whether the writer took the course comes only from the document's own colour coding (the CS document marks courses it took in green and hearsay in orange). Otherwise it is "unknown".
- Professor names and terms are shown as written. They are not linked to professor records, to avoid false matches.
- Only opinions about courses in the four departments are imported (49 entries about GE, math and other courses are skipped).

## Tests

```bash
npm test
```

`tests/db/` runs the real migrations against [PGlite](https://pglite.dev) (Postgres compiled to WebAssembly) with stub `auth` and `storage` schemas and the same `anon` / `authenticated` / `service_role` roles Supabase uses. The 47 tests cover:

- catalogue import idempotency, version history, deactivation and the prerequisite tree;
- that only `service_role` can run imports;
- search aliases (`CS 161`, `cs161`, `ICS 46`, `inf 131`, `swe43`);
- the verified badge (granted only for a confirmed `@uci.edu` email, removed when the email changes);
- anonymous reviews hiding the author from other users and from public views;
- one review per (user, course, professor, term), the 5-tag limit, personal-info rejection and rate limits;
- votes: one per user, no voting on your own review;
- aggregation: course averages weight every review equally, professor stats never include other courses, grade distributions hidden below the privacy threshold;
- moderation and account deletion.

## How the database is organised

All migrations are in `supabase/migrations/`, in order.

```
universities ─┬─ departments ─── courses ─┬─ course_catalogue_versions   (history per catalogue year)
              │                           ├─ course_prerequisites        (resolved links between courses)
              │                           ├─ course_cross_listings
              │                           ├─ course_offerings ── professors, academic_terms
              │                           ├─ reviews ─┬─ review_tag_assignments ── review_tags
              │                           │           ├─ review_votes
              │                           │           └─ reports
              │                           ├─ bookmarks
              │                           └─ external_opinions ── external_opinion_sources
              └─ profiles (1:1 with auth.users)
catalogue_import_runs · moderation_actions · content_requests
```

Key points:

- **courses** store the catalogue fields, a `prerequisite_tree` (jsonb), `code_normalized` (`COMPSCI161`) and `search_keys`, which include department aliases (`CS161`, `CS 161`) so search matches what students type.
- **reviews** reference a course, optionally a professor and a term (`academic_terms`). A unique index on `(user_id, course_id, professor_id, term_id)` with `NULLS NOT DISTINCT` enforces one review per combination. Each review has nine 1–5 ratings, three yes/no/n.a. answers, hours per week, an optional grade, short-answer prompts and up to five tags.
- **review_votes** has a primary key on `(review_id, user_id)`, so a user can vote once; a trigger blocks voting on your own review.
- **profiles** are created by a trigger on sign-up. `is_verified_uci` is set by a trigger when the confirmed email's domain is in `universities.email_domains`.
- Public pages read from **views** (`course_cards`, `review_feed`, `course_rating_summary`, `course_professor_summary`, `course_rating_distribution`, `course_tag_counts`, `public_profiles`) and **functions** (`search_courses`, `course_stats`, `autocomplete`, `home_highlights`, `professor_courses`). `review_feed` blanks out the author of anonymous reviews for everyone except the author.
- Imports go through `import_catalogue`, `import_offerings` and `import_external_opinions`, which only `service_role` can execute.

## How ratings are calculated

- A course's averages use **every visible review equally**. They are not an average of per-professor averages, so a professor with 40 reviews counts 40 times and one with 2 counts twice.
- Professor stats on a course page use **only that professor's reviews of that course**, never their other courses.
- Teaching quality and "would take again with this professor" are only collected when a professor is selected.
- Every number is shown with its sample size. Fewer than 5 reviews is labelled as a small sample.
- Grade distributions are hidden until at least **5** reviews in the current filter report a grade (`grade_privacy_threshold()`), so a single student's grade can't be singled out.
- Removed and hidden reviews are excluded everywhere.

## Security model

- Row Level Security is on for every table. Public data is readable by anyone; writes require sign-in and are limited to your own rows. Moderation actions require the `moderator` or `admin` role, checked in the database.
- Users can update only specific columns (for example the text and ratings of their own review, never its author or status).
- Triggers rate-limit reviews (5 per hour), votes (30 per minute), reports and content requests, and reject review text containing email addresses or phone numbers.
- The browser only ever has the anon key. The service-role key is used only by the local import scripts.
- Avatars are stored in a public bucket under a folder per user; users can only write to their own folder.
- Account deletion removes the auth user; their reviews are deleted with it.

**The verified badge** means "this account has confirmed it controls a `@uci.edu` email address". It does not prove the person is a current student or took the course, and the app says so wherever the badge appears.

## Adding departments or universities

- **Department:** add an entry to the department list at the top of `scripts/catalogue/scrape_catalogue.py` (code, name, catalogue slug and student aliases), re-run the scraper and the importer, then the offerings fetch. Nothing in the frontend is hard-coded to the four departments.
- **University:** the schema is multi-university (`universities` → `departments` → `courses`, each university with its own `email_domains`). A new university needs its own scraper that outputs the same JSON shape, and a row in `universities`. Course URLs are currently `/courses/<code>`; with more than one university they would need a university prefix.

## Assumptions and known limitations

- **No invented data.** The database ships with no demo reviews. Everything shown comes from the catalogue, the Schedule of Classes history or real users. The PDF opinions are shown as attributed quotes and never as ratings.
- **Catalogue scope:** 269 courses currently listed in the 2026–27 catalogue (I&C SCI 28, COMPSCI 143, IN4MATX 52, SWE 46). Prerequisites that point to other departments (MATH, STATS, EECS, …) are shown as text but are not clickable, because those courses are not imported.
- **Renumbered courses:** some IN4MATX courses were renumbered or moved to SWE. Opinions and history that refer to old numbers not in the current catalogue are not linked.
- **Teaching history coverage** depends on the Anteater API: TAs, some visiting lecturers and "STAFF" placeholders may be missing. All summer sessions are stored as "Summer".
- **Terms:** reviews can be for any term from Fall 2015 to the current one; future terms are rejected.
- **Email delivery** uses Supabase's default sender until custom SMTP is set up.
- **Bundle size:** the main JavaScript chunk is about 240 KB gzipped; page components are already lazy-loaded.
