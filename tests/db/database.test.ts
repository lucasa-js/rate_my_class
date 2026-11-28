/**
 * Database tests: run every migration in PGlite, import the real scraped UCI
 * catalogue and offerings, then exercise business rules, RLS and aggregation.
 *
 * All reviews created here are throwaway test fixtures inside an in-memory
 * database; they never touch a real project.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, createDb, createUser, type Db } from './harness'

const ROOT = path.resolve(__dirname, '../..')
const catalogue = JSON.parse(readFileSync(path.join(ROOT, 'data/catalogue/uci-2026-27.json'), 'utf8'))
const offerings = JSON.parse(readFileSync(path.join(ROOT, 'data/offerings/uci-offerings.json'), 'utf8'))

let db: Db
let alice: string, bob: string, carol: string, admin: string
let cs161: string, ics33: string
let profA: string, profB: string
let fall2024: string, winter2025: string, spring2025: string

const svc = { role: 'service_role' as const }
const anon = { role: 'anon' as const }
const user = (uid: string) => ({ role: 'authenticated' as const, uid })

async function one<T>(q: Promise<{ rows: T[] }>) {
  return (await q).rows[0]
}

async function insertReview(uid: string, fields: Record<string, unknown>) {
  const cols = Object.keys(fields)
  const vals = Object.values(fields)
  const sql = `insert into public.reviews (user_id, ${cols.join(', ')})
               values ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) returning id`
  return (await one<{ id: string }>(as(db, user(uid), sql, [uid, ...vals]))).id
}

const base = () => ({ overall_rating: 4, difficulty_rating: 3, workload_rating: 3 })

beforeAll(async () => {
  db = await createDb()
  await as(db, svc, 'select public.import_catalogue($1::jsonb)', [catalogue])
  await as(db, svc, 'select public.import_offerings($1::jsonb)', [offerings])

  alice = await createUser(db, 'alice@uci.edu', { username: 'alice' })
  bob = await createUser(db, 'bob@gmail.com', { username: 'bob' })
  carol = await createUser(db, 'carol@ics.uci.edu', { username: 'carol' })
  admin = await createUser(db, 'admin@uci.edu', { username: 'admin_user' })
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [admin])

  cs161 = (await one<{ id: string }>(db.query(`select id from courses where code = 'COMPSCI 161'`))).id
  ics33 = (await one<{ id: string }>(db.query(`select id from courses where code = 'I&C SCI 33'`))).id
  const profs = await db.query<{ professor_id: string }>(
    `select professor_id from course_professors where course_id = $1 order by professor_name limit 2`,
    [cs161],
  )
  ;[profA, profB] = profs.rows.map((r) => r.professor_id)
  const term = async (y: number, q: string) =>
    (await one<{ id: string }>(db.query(`select id from academic_terms where year = $1 and quarter = $2`, [y, q]))).id
  fall2024 = await term(2024, 'fall')
  winter2025 = await term(2025, 'winter')
  spring2025 = await term(2025, 'spring')
}, 120_000)

describe('catalogue import', () => {
  it('imports every scraped course', async () => {
    const expected = catalogue.departments.reduce((n: number, d: { courses: unknown[] }) => n + d.courses.length, 0)
    const { n } = (await one<{ n: number }>(db.query('select count(*)::int as n from courses')))!
    expect(n).toBe(expected)
  })

  it('is idempotent: re-running changes nothing and creates no duplicates', async () => {
    const before = await one<{ courses: number; versions: number; prereqs: number }>(db.query(
      `select (select count(*)::int from courses) courses,
              (select count(*)::int from course_catalogue_versions) versions,
              (select count(*)::int from course_prerequisites) prereqs`))
    const res = await one<{ r: { inserted: number; updated: number; unchanged: number } }>(
      as(db, svc, 'select public.import_catalogue($1::jsonb) as r', [catalogue]))
    expect(res!.r.inserted).toBe(0)
    expect(res!.r.updated).toBe(0)
    expect(res!.r.unchanged).toBe(before!.courses)
    const after = await one(db.query(
      `select (select count(*)::int from courses) courses,
              (select count(*)::int from course_catalogue_versions) versions,
              (select count(*)::int from course_prerequisites) prereqs`))
    expect(after).toEqual(before)
    await as(db, svc, 'select public.import_offerings($1::jsonb)', [offerings])
    const dupes = await one<{ n: number }>(db.query(
      `select count(*)::int n from (select course_id, professor_id, term_id from course_offerings
        group by 1,2,3 having count(*) > 1) x`))
    expect(dupes!.n).toBe(0)
  })

  it('keeps reviews and records a new version when course information changes', async () => {
    const reviewId = await insertReview(alice, { ...base(), course_id: ics33, term_id: fall2024 })
    const changed = structuredClone(catalogue)
    const dept = changed.departments.find((d: { code: string }) => d.code === 'I&C SCI')
    const course = dept.courses.find((c: { course_number: string }) => c.course_number === '33')
    course.description = course.description + ' (updated for testing)'
    changed.catalogue_year = '2027-28'
    const res = await one<{ r: { updated: number } }>(as(db, svc, 'select public.import_catalogue($1::jsonb) as r', [changed]))
    expect(res!.r.updated).toBe(1)
    const c = await one<{ description: string; catalogue_year: string; versions: number }>(db.query(
      `select description, catalogue_year,
              (select count(*)::int from course_catalogue_versions v where v.course_id = c.id) versions
         from courses c where id = $1`, [ics33]))
    expect(c!.description).toMatch(/updated for testing/)
    expect(c!.catalogue_year).toBe('2027-28')
    expect(c!.versions).toBe(2)
    const still = await one<{ n: number }>(db.query('select count(*)::int n from reviews where id = $1', [reviewId]))
    expect(still!.n).toBe(1)
    await db.query('delete from reviews where id = $1', [reviewId])
  })

  it('preserves AND/OR prerequisite structure and links known courses', async () => {
    const c = await one<{ prerequisite_tree: { required: { and: unknown[] } } }>(
      db.query(`select prerequisite_tree from courses where code = 'COMPSCI 161'`))
    const tree = c!.prerequisite_tree.required
    expect(tree.and).toContainEqual({ course: 'I&C SCI 46', min_grade: 'C' })
    expect(tree.and).toContainEqual({ or: [{ course: 'MATH 2B' }, { text: 'AP Calculus BC with a minimum score of 4' }] })
    const link = await one<{ code: string }>(db.query(
      `select rc.code from course_prerequisites p join courses rc on rc.id = p.required_course_id
        where p.course_id = $1 and p.required_code = 'I&C SCI 46'`, [cs161]))
    expect(link!.code).toBe('I&C SCI 46')
  })

  it('only service_role may run imports', async () => {
    await expect(as(db, user(alice), 'select public.import_catalogue($1::jsonb)', [catalogue])).rejects.toThrow(/permission denied/)
    await expect(as(db, anon, 'select public.import_offerings($1::jsonb)', [offerings])).rejects.toThrow(/permission denied/)
  })
})

describe('search', () => {
  const search = async (q: string) =>
    (await as<{ code: string }>(db, anon, `select code from public.search_courses($1)`, [q])).rows.map((r) => r.code)

  it.each([
    ['CS 161', 'COMPSCI 161'],
    ['cs161', 'COMPSCI 161'],
    ['COMPSCI 161', 'COMPSCI 161'],
    ['ICS 46', 'I&C SCI 46'],
    ['I&C SCI 46', 'I&C SCI 46'],
    ['ics46', 'I&C SCI 46'],
    ['inf 131', 'IN4MATX 131'],
    ['informatics 131', 'IN4MATX 131'],
    ['swe43', 'SWE 43'],
  ])('"%s" finds %s first', async (q, code) => {
    expect((await search(q))[0]).toBe(code)
  })

  it('matches titles and description keywords', async () => {
    expect(await search('algorithms')).toContain('COMPSCI 161')
    expect(await search('information retrieval')).toContain('COMPSCI 121')
  })

  it('autocomplete returns courses for partial codes', async () => {
    const r = await one<{ a: { courses: { code: string }[] } }>(as(db, anon, `select public.autocomplete('cs 16') a`))
    expect(r!.a.courses.map((c) => c.code)).toContain('COMPSCI 161')
  })
})

describe('profiles and verification', () => {
  it('gives a verified-school-email badge only to confirmed uci.edu addresses', async () => {
    const rows = await db.query<{ username: string; has: boolean }>(
      `select username, has_verified_school_email has from public_profiles where username in ('alice','bob','carol')`)
    const map = Object.fromEntries(rows.rows.map((r) => [r.username, r.has]))
    expect(map).toEqual({ alice: true, bob: false, carol: true })
    const unconfirmed = await createUser(db, 'dave@uci.edu', { username: 'dave', confirmed: false })
    const d = await one<{ v: boolean }>(db.query(`select verified_university_id is not null v from profiles where id = $1`, [unconfirmed]))
    expect(d!.v).toBe(false)
  })

  it('never exposes email addresses in public views', async () => {
    const cols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public'
        and table_name in ('profiles','public_profiles','review_feed')`)
    expect(cols.rows.map((c) => c.column_name)).not.toContain('email')
  })

  it('users cannot grant themselves a role or verification', async () => {
    await expect(as(db, user(bob), `update profiles set role = 'admin' where id = $1`, [bob])).rejects.toThrow(/permission denied/)
    await expect(as(db, user(bob), `update profiles set verified_university_id = university_id where id = $1`, [bob])).rejects.toThrow(/permission denied/)
    await as(db, user(bob), `update profiles set bio = 'hi' where id = $1`, [bob])
    const r = await as(db, user(bob), `update profiles set bio = 'hacked' where id = $1 returning id`, [alice])
    expect(r.rows).toHaveLength(0)
  })
})

describe('reviews', () => {
  it('anonymous visitors cannot write', async () => {
    await expect(as(db, anon, `insert into reviews (course_id, term_id, user_id, overall_rating, difficulty_rating, workload_rating)
      values ($1, $2, $3, 5, 5, 5)`, [cs161, fall2024, alice])).rejects.toThrow()
  })

  it('cannot submit as someone else', async () => {
    await expect(as(db, user(bob), `insert into reviews (course_id, term_id, user_id, overall_rating, difficulty_rating, workload_rating)
      values ($1, $2, $3, 5, 5, 5)`, [cs161, fall2024, alice])).rejects.toThrow()
  })

  it('limits one review per course, professor and term but allows retakes', async () => {
    const r1 = await insertReview(carol, { ...base(), course_id: ics33, professor_id: profA, term_id: winter2025 })
    await expect(insertReview(carol, { ...base(), course_id: ics33, professor_id: profA, term_id: winter2025 }))
      .rejects.toThrow(/duplicate key/)
    const r2 = await insertReview(carol, { ...base(), course_id: ics33, professor_id: profA, term_id: spring2025 })
    // Unknown professor is also limited to one per term (NULLS NOT DISTINCT).
    const r3 = await insertReview(carol, { ...base(), course_id: ics33, term_id: winter2025 })
    await expect(insertReview(carol, { ...base(), course_id: ics33, term_id: winter2025 })).rejects.toThrow(/duplicate key/)
    await db.query('delete from reviews where id = any($1)', [[r1, r2, r3]])
  })

  it('rejects out-of-range ratings and personal information', async () => {
    await expect(insertReview(alice, { ...base(), overall_rating: 6, course_id: cs161, term_id: fall2024 })).rejects.toThrow(/check constraint/)
    await expect(insertReview(alice, { ...base(), course_id: cs161, term_id: fall2024, body: 'email me at someone@example.com' }))
      .rejects.toThrow(/email addresses or phone numbers/)
  })

  it('stores but never exposes the author of anonymous reviews', async () => {
    const id = await insertReview(alice, { ...base(), course_id: cs161, professor_id: profA, term_id: fall2024, is_anonymous: true, body: 'Hard but fair.' })
    const pub = await one<{ author_id: string | null; author_username: string | null; is_mine: boolean }>(
      as(db, user(bob), `select author_id, author_username, is_mine from review_feed where id = $1`, [id]))
    expect(pub).toEqual({ author_id: null, author_username: null, is_mine: false })
    const mine = await one<{ is_mine: boolean }>(as(db, user(alice), `select is_mine from review_feed where id = $1`, [id]))
    expect(mine!.is_mine).toBe(true)
    // The base table is not readable by other users.
    const base_ = await as(db, user(bob), `select user_id from reviews where id = $1`, [id])
    expect(base_.rows).toHaveLength(0)
    const anonBase = await as(db, anon, `select user_id from reviews where id = $1`, [id])
    expect(anonBase.rows).toHaveLength(0)
    await db.query('delete from reviews where id = $1', [id])
  })

  it('only the author can edit or delete, and cannot change protected fields', async () => {
    const id = await insertReview(alice, { ...base(), course_id: cs161, term_id: fall2024 })
    const other = await as(db, user(bob), `update reviews set body = 'x' where id = $1 returning id`, [id])
    expect(other.rows).toHaveLength(0)
    await expect(as(db, user(alice), `update reviews set status = 'published', user_id = $2 where id = $1`, [id, bob])).rejects.toThrow(/permission denied/)
    const ok = await as<{ edited_at: string | null }>(db, user(alice), `update reviews set body = 'Edited' where id = $1 returning edited_at`, [id])
    expect(ok.rows[0].edited_at).not.toBeNull()
    const del = await as(db, user(bob), `delete from reviews where id = $1 returning id`, [id])
    expect(del.rows).toHaveLength(0)
    const del2 = await as(db, user(alice), `delete from reviews where id = $1 returning id`, [id])
    expect(del2.rows).toHaveLength(1)
  })

  it('limits tags to five per review', async () => {
    const id = await insertReview(alice, { ...base(), course_id: cs161, term_id: winter2025 })
    for (let t = 1; t <= 5; t++) {
      await as(db, user(alice), `insert into review_tag_assignments (review_id, tag_id) values ($1, $2)`, [id, t])
    }
    await expect(as(db, user(alice), `insert into review_tag_assignments (review_id, tag_id) values ($1, 6)`, [id])).rejects.toThrow(/at most 5 tags/)
    await expect(as(db, user(bob), `insert into review_tag_assignments (review_id, tag_id) values ($1, 7)`, [id])).rejects.toThrow()
    await db.query('delete from reviews where id = $1', [id])
  })
})

describe('voting', () => {
  let reviewId: string
  beforeAll(async () => {
    reviewId = await insertReview(alice, { ...base(), course_id: cs161, term_id: spring2025 })
  })

  it('one vote per user, changeable and removable, never on your own review', async () => {
    await as(db, user(bob), `insert into review_votes (review_id, user_id, value) values ($1, $2, 1)`, [reviewId, bob])
    await expect(as(db, user(bob), `insert into review_votes (review_id, user_id, value) values ($1, $2, 1)`, [reviewId, bob]))
      .rejects.toThrow(/duplicate key/)
    await as(db, user(carol), `insert into review_votes (review_id, user_id, value) values ($1, $2, -1)`, [reviewId, carol])
    let h = await one<{ upvotes: number; downvotes: number; score: number }>(db.query(`select upvotes, downvotes, score from review_helpfulness where review_id = $1`, [reviewId]))
    expect(h).toEqual({ upvotes: 1, downvotes: 1, score: 0 })
    await as(db, user(carol), `update review_votes set value = 1 where review_id = $1 and user_id = $2`, [reviewId, carol])
    h = await one(db.query(`select upvotes, downvotes, score from review_helpfulness where review_id = $1`, [reviewId]))
    expect(h).toEqual({ upvotes: 2, downvotes: 0, score: 2 })
    await as(db, user(carol), `delete from review_votes where review_id = $1 and user_id = $2`, [reviewId, carol])
    h = await one(db.query(`select upvotes, downvotes, score from review_helpfulness where review_id = $1`, [reviewId]))
    expect(h).toEqual({ upvotes: 1, downvotes: 0, score: 1 })
    await expect(as(db, user(alice), `insert into review_votes (review_id, user_id, value) values ($1, $2, 1)`, [reviewId, alice]))
      .rejects.toThrow(/own review/)
    await expect(as(db, anon, `insert into review_votes (review_id, user_id, value) values ($1, $2, 1)`, [reviewId, bob])).rejects.toThrow()
    await expect(as(db, user(bob), `insert into review_votes (review_id, user_id, value) values ($1, $2, 1)`, [reviewId, carol])).rejects.toThrow()
  })

  it('individual votes are private', async () => {
    const r = await as(db, user(carol), `select * from review_votes where review_id = $1`, [reviewId])
    expect(r.rows).toHaveLength(0)
  })

  it('votes do not change rating averages', async () => {
    const before = await one(as(db, anon, `select course_stats($1) -> 'averages' a`, [cs161]))
    await as(db, user(carol), `insert into review_votes (review_id, user_id, value) values ($1, $2, -1)`, [reviewId, carol])
    const after = await one(as(db, anon, `select course_stats($1) -> 'averages' a`, [cs161]))
    expect(after).toEqual(before)
  })
})

describe('rating aggregation', () => {
  let ids: string[] = []
  beforeAll(async () => {
    await db.query('delete from reviews where course_id = $1', [cs161])
    const u = [alice, bob, carol, admin]
    // Professor A: 3 reviews (overall 5,5,2). Professor B: 1 review (overall 1). Unknown: 1 review (overall 3).
    ids = [
      await insertReview(u[0], { overall_rating: 5, difficulty_rating: 4, workload_rating: 4, hours_per_week: 10, would_recommend: 'yes', would_take_again: 'yes', teaching_quality_rating: 5, course_id: cs161, professor_id: profA, term_id: fall2024 }),
      await insertReview(u[1], { overall_rating: 5, difficulty_rating: 5, workload_rating: 5, hours_per_week: 14, would_recommend: 'yes', would_take_again: 'na', teaching_quality_rating: 4, course_id: cs161, professor_id: profA, term_id: fall2024, grade_received: 'A' }),
      await insertReview(u[2], { overall_rating: 2, difficulty_rating: 5, workload_rating: 5, would_recommend: 'no', would_take_again: 'no', course_id: cs161, professor_id: profA, term_id: winter2025 }),
      await insertReview(u[3], { overall_rating: 1, difficulty_rating: 3, workload_rating: 2, hours_per_week: 6, would_recommend: 'na', course_id: cs161, professor_id: profB, term_id: winter2025 }),
      await insertReview(u[0], { overall_rating: 3, difficulty_rating: 4, workload_rating: 3, would_recommend: 'yes', teaching_quality_rating: 5, course_id: cs161, term_id: spring2025 }),
    ]
  })

  it('weights every review equally for the course (not an average of professor averages)', async () => {
    const s = await one<{ s: { review_count: number; averages: { overall: string } } }>(as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(s!.s.review_count).toBe(5)
    // (5+5+2+1+3)/5 = 3.2. Averaging professor averages would give (4+1+3)/3 = 2.67.
    expect(Number(s!.s.averages.overall)).toBeCloseTo(3.2, 2)
  })

  it('ignores unanswered questions instead of counting them as zero', async () => {
    const s = await one<{ s: { avg_hours_per_week: string; response_counts: { hours_per_week: number } } }>(
      as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(Number(s!.s.avg_hours_per_week)).toBeCloseTo(10, 1) // (10+14+6)/3
    expect(s!.s.response_counts.hours_per_week).toBe(3)
  })

  it('computes recommendation percentages from Yes/No answers only', async () => {
    const s = await one<{ s: { yes_no: { would_recommend: { yes: number; no: number; na: number; pct_yes: string } } } }>(
      as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(s!.s.yes_no.would_recommend).toMatchObject({ yes: 3, no: 1, na: 1 })
    expect(Number(s!.s.yes_no.would_recommend.pct_yes)).toBe(75)
  })

  it('recomputes for a single professor on this course only', async () => {
    const s = await one<{ s: { review_count: number; averages: { overall: string } } }>(
      as(db, anon, `select course_stats($1, $2) s`, [cs161, profA]))
    expect(s!.s.review_count).toBe(3)
    expect(Number(s!.s.averages.overall)).toBeCloseTo(4, 2)
    // A review of professor A in a different course must not leak in.
    const other = await insertReview(carol, { overall_rating: 1, difficulty_rating: 1, workload_rating: 1, course_id: ics33, professor_id: profA, term_id: fall2024 })
    const row = await one<{ review_count: number; avg_overall: string; take_again_pct: string }>(
      db.query(`select review_count, avg_overall, take_again_pct from course_professor_summary where course_id = $1 and professor_id = $2`, [cs161, profA]))
    expect(row!.review_count).toBe(3)
    expect(Number(row!.avg_overall)).toBeCloseTo(4, 2)
    expect(Number(row!.take_again_pct)).toBe(50) // yes, no (na excluded)
    await db.query('delete from reviews where id = $1', [other])
  })

  it('excludes unknown-professor reviews from professor statistics', async () => {
    const rows = await db.query<{ n: number }>(`select sum(review_count)::int n from course_professor_summary where course_id = $1`, [cs161])
    expect(rows.rows[0].n).toBe(4)
  })

  it('filters by term and academic year', async () => {
    const t = await one<{ s: { review_count: number } }>(as(db, anon, `select course_stats($1, null, $2) s`, [cs161, winter2025]))
    expect(t!.s.review_count).toBe(2)
    // Academic year 2024-25 = Fall 2024, Winter 2025, Spring 2025.
    const y = await one<{ s: { review_count: number } }>(as(db, anon, `select course_stats($1, null, null, 2024) s`, [cs161]))
    expect(y!.s.review_count).toBe(5)
  })

  it('builds a zero-filled distribution', async () => {
    const s = await one<{ s: { distribution: { rating: number; count: number }[] } }>(as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(s!.s.distribution.map((d) => d.count)).toEqual([1, 1, 1, 0, 2])
  })

  it('hides self-reported grades below the privacy threshold', async () => {
    const s = await one<{ s: { grades: unknown; grade_reports: number } }>(as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(s!.s.grade_reports).toBe(1)
    expect(s!.s.grades).toBeNull()
  })

  it('hidden reviews drop out of every statistic', async () => {
    await as(db, user(admin), `select moderate_review($1, 'hide_review', 'test')`, [ids[3]])
    const s = await one<{ s: { review_count: number } }>(as(db, anon, `select course_stats($1) s`, [cs161]))
    expect(s!.s.review_count).toBe(4)
    const feed = await as(db, anon, `select id from review_feed where id = $1`, [ids[3]])
    expect(feed.rows).toHaveLength(0)
    await as(db, user(admin), `select moderate_review($1, 'restore_review')`, [ids[3]])
  })

  it('search sorting uses real aggregates and shows unrated courses', async () => {
    const r = await as<{ code: string; review_count: number }>(db, anon,
      `select code, review_count from search_courses(null, null, null, null, null, null, null, null, null, 1, null, false, 'most_reviewed', 5)`)
    expect(r.rows[0].code).toBe('COMPSCI 161')
    const unrated = await as<{ review_count: number; avg_overall: string | null }>(db, anon,
      `select review_count, avg_overall from search_courses('COMPSCI 162')`)
    expect(unrated.rows[0]).toEqual({ review_count: 0, avg_overall: null })
  })
})

describe('moderation and admin', () => {
  it('students cannot moderate or read reports of others', async () => {
    const id = await one<{ id: string }>(db.query(`select id from reviews limit 1`))
    await expect(as(db, user(bob), `select moderate_review($1, 'hide_review')`, [id!.id])).rejects.toThrow(/Moderator access/)
    await as(db, user(bob), `insert into reports (review_id, reporter_id, reason) values ($1, $2, 'spam')`, [id!.id, bob])
    await expect(as(db, user(bob), `insert into reports (review_id, reporter_id, reason) values ($1, $2, 'spam')`, [id!.id, bob])).rejects.toThrow(/duplicate/)
    const seen = await as(db, user(carol), `select * from reports`)
    expect(seen.rows).toHaveLength(0)
    const staff = await as(db, user(admin), `select * from reports`)
    expect(staff.rows.length).toBeGreaterThan(0)
  })

  it('students cannot edit catalogue data; admins can', async () => {
    const r = await as(db, user(bob), `update courses set title = 'x' where id = $1 returning id`, [cs161])
    expect(r.rows).toHaveLength(0)
    await expect(as(db, user(bob), `insert into professors (university_id, name) select id, 'Fake' from universities`)).rejects.toThrow()
    const ok = await as(db, user(admin), `insert into professors (university_id, name) select id, 'New Lecturer' from universities returning id`)
    expect(ok.rows).toHaveLength(1)
  })

  it('import runs are visible to staff only', async () => {
    expect((await as(db, user(bob), `select * from catalogue_import_runs`)).rows).toHaveLength(0)
    expect((await as(db, user(admin), `select * from catalogue_import_runs`)).rows.length).toBeGreaterThan(0)
  })
})

describe('account deletion', () => {
  it('removes the user and their content', async () => {
    const eve = await createUser(db, 'eve@uci.edu', { username: 'eve' })
    await insertReview(eve, { ...base(), course_id: ics33, term_id: fall2024 })
    await as(db, user(eve), `insert into bookmarks (user_id, course_id) values ($1, $2)`, [eve, ics33])
    await as(db, user(eve), `select delete_my_account()`)
    const left = await one<{ n: number }>(db.query(
      `select (select count(*) from profiles where id = $1) + (select count(*) from reviews where user_id = $1)
            + (select count(*) from bookmarks where user_id = $1) as n`, [eve]))
    expect(Number(left!.n)).toBe(0)
  })
})
