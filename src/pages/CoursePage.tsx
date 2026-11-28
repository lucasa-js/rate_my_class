import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BookOpen, ExternalLink, FileText, Info, MessageSquareQuote, PenSquare, Scale, Users } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BookmarkButton } from '@/components/course/BookmarkButton'
import { PrereqTree } from '@/components/course/PrereqTree'
import { ProfessorTable } from '@/components/course/ProfessorTable'
import { BigScore, Histogram, PercentBar, RatingBar, SampleSize, intensityWord } from '@/components/common/Ratings'
import { EmptyState, ErrorState } from '@/components/common/States'
import { TagChip } from '@/components/common/TagChip'
import { Container } from '@/components/layout/Layout'
import { ReviewCard } from '@/components/review/ReviewCard'
import {
  useCourseBySlug,
  useCourseOfferingTerms,
  useCourseProfessors,
  useCourseStats,
  useExternalOpinions,
  useProfessorSummaries,
  useRelatedCourses,
  useReviews,
  useTerms,
  type StatsFilter,
} from '@/lib/api'
import { LEVEL_LABELS, QUARTERS, RATING_CATEGORIES, REVIEW_SORTS, SMALL_SAMPLE, TRI_QUESTIONS } from '@/lib/constants'
import { academicYearLabel, coursePath, fmtDate, fmtRating, fmtUnits, num } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { Course, CourseStats, Quarter } from '@/lib/types'

const ANY = '__any'

function useKnownCourseCodes() {
  return useQuery({
    queryKey: ['known-codes'],
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.from('courses').select('code_normalized')
      if (error) throw error
      return new Set((data ?? []).map((r) => r.code_normalized as string))
    },
  })
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

function StatsOverview({ stats }: { stats: CourseStats }) {
  const rec = stats.yes_no.would_recommend
  const hours = num(stats.avg_hours_per_week)
  const diff = num(stats.averages.difficulty)
  const work = num(stats.averages.workload)
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Difficulty" value={fmtRating(diff)} sub={intensityWord(diff, 'difficulty')} />
        <Stat label="Workload" value={fmtRating(work)} sub={intensityWord(work, 'workload')} />
        <Stat label="Avg. weekly hours outside class" value={hours === null ? '–' : `${hours.toFixed(1)} h`} sub={`${stats.response_counts.hours_per_week ?? 0} responses`} />
        <Stat label="Would recommend" value={rec?.pct_yes == null ? '–' : `${Math.round(Number(rec.pct_yes))}%`} sub={rec ? `${rec.yes} of ${rec.yes + rec.no} answered yes/no` : 'No answers'} />
      </div>
      <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        High difficulty or workload does not mean a course is bad. Many of the most valuable courses are demanding. Colours show intensity, not quality.
      </p>
      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="breakdown">
          <h3 id="breakdown" className="mb-3 font-semibold">Rating breakdown</h3>
          <div className="space-y-2.5">
            {RATING_CATEGORIES.map((c) => (
              <RatingBar
                key={c.key}
                label={c.label}
                value={stats.averages[c.key]}
                neutral={c.neutral}
                hint={c.description}
                count={c.key === 'overall' || c.key === 'difficulty' || c.key === 'workload' ? undefined : stats.response_counts[c.key]}
              />
            ))}
          </div>
        </section>
        <section aria-labelledby="dist">
          <h3 id="dist" className="mb-3 font-semibold">Overall rating distribution</h3>
          <Histogram data={stats.distribution} />
          <h3 className="mb-3 mt-6 font-semibold">Course details from reviewers</h3>
          <div className="space-y-3">
            {TRI_QUESTIONS.filter((q) => q.key !== 'would_recommend').map((q) => {
              const yn = stats.yes_no[q.key]
              return <PercentBar key={q.key} label={q.short} pct={yn?.pct_yes ?? null} n={yn ? yn.yes + yn.no : 0} />
            })}
          </div>
        </section>
      </div>
      {stats.tags.length > 0 && (
        <section>
          <h3 className="mb-3 font-semibold">Frequently selected tags</h3>
          <div className="flex flex-wrap gap-1.5">
            {stats.tags.slice(0, 12).map((t) => (
              <TagChip key={t.slug} label={t.label} count={t.count} />
            ))}
          </div>
        </section>
      )}
      <section className="rounded-xl border p-4">
        <h3 className="font-semibold">Self-reported grades</h3>
        {stats.grades ? (
          <>
            <p className="mb-3 text-xs text-muted-foreground">
              Reported voluntarily by {stats.grade_reports} reviewers. These are not official UCI grade distributions and may not be representative.
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(stats.grades)
                .sort()
                .map(([g, n]) => (
                  <span key={g} className="rounded-lg border px-2.5 py-1 text-sm tabular-nums">
                    <span className="font-semibold">{g}</span> <span className="text-muted-foreground">{n}</span>
                  </span>
                ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Hidden to protect privacy until at least {stats.grade_threshold} reviewers report a grade ({stats.grade_reports} so far). Grades are
            self-reported and are not official UCI distributions.
          </p>
        )}
      </section>
    </div>
  )
}

function CourseInformation({ course, known }: { course: Course; known: Set<string> }) {
  const related = useRelatedCourses(course.id)
  const rows: [string, string | null][] = [
    ['Corequisites', course.corequisite_text],
    ['Concurrent with', course.concurrent_text],
    ['Restrictions', course.restrictions],
    ['Same as (cross-listed)', course.same_as_text],
    ['Overlaps with', course.overlaps_text],
    ['Repeatability', course.repeatability],
    ['Grading option', course.grading_option],
    ['General education', course.ge_text],
  ]
  return (
    <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
      <div className="space-y-6">
        <section>
          <h3 className="mb-2 font-semibold">Description</h3>
          <p className="leading-relaxed">{course.description ?? 'No description in the catalogue.'}</p>
        </section>
        <section>
          <h3 className="mb-2 font-semibold">Prerequisites</h3>
          {course.prerequisite_text ? (
            <>
              <p className="mb-3 text-sm">{course.prerequisite_text}</p>
              {course.prerequisite_tree?.required && (
                <div className="space-y-2 rounded-xl bg-surface p-3 text-sm">
                  <p className="text-xs font-medium text-muted-foreground">Required (structure preserved from the catalogue)</p>
                  <PrereqTree node={course.prerequisite_tree.required} known={known} />
                  {course.prerequisite_tree.recommended && (
                    <>
                      <p className="pt-2 text-xs font-medium text-muted-foreground">Recommended</p>
                      <PrereqTree node={course.prerequisite_tree.recommended} known={known} />
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">None listed.</p>
          )}
        </section>
        <dl className="divide-y rounded-xl border">
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="grid gap-1 p-3 text-sm sm:grid-cols-[12rem_1fr]">
                <dt className="text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          Source: UCI General Catalogue {course.catalogue_year}.{' '}
          {course.catalogue_url && (
            <a href={course.catalogue_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
              View the official catalogue entry
            </a>
          )}
          {!course.is_active && ' This course no longer appears in the latest catalogue.'}
        </p>
      </div>
      <aside className="space-y-6">
        <section>
          <h3 className="mb-2 font-semibold">Leads to</h3>
          {related.data?.leadsTo.length ? (
            <ul className="space-y-1 text-sm">
              {related.data.leadsTo.map((c) => (
                <li key={c.id}>
                  <Link to={coursePath(c.code)} className="font-medium text-primary hover:underline">
                    {c.code}
                  </Link>{' '}
                  <span className="text-muted-foreground">{c.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No courses in the database list this as a prerequisite.</p>
          )}
        </section>
        {related.data && related.data.crossListed.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold">Cross-listed as</h3>
            <ul className="space-y-1 text-sm">
              {related.data.crossListed.map((x) => (
                <li key={x.cross_listed_code}>
                  {x.target ? (
                    <Link to={coursePath(x.target.code)} className="font-medium text-primary hover:underline">
                      {x.target.code}
                    </Link>
                  ) : (
                    x.cross_listed_code
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  )
}

function ExternalOpinionsSection({ courseId }: { courseId: string }) {
  const { data } = useExternalOpinions(courseId)
  if (!data?.length) return null
  const bySource = new Map<string, typeof data>()
  for (const o of data) bySource.set(o.source.slug, [...(bySource.get(o.source.slug) ?? []), o])
  return (
    <section className="mt-10" aria-labelledby="external">
      <h3 id="external" className="flex items-center gap-2 font-semibold">
        <MessageSquareQuote className="size-4 text-primary" /> Opinions collected from other sources
      </h3>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">
        These comments were compiled by students outside RateMyCourse and imported with their source. They are not reviews by RateMyCourse users,
        have no ratings, and do not affect any score on this page.
      </p>
      <div className="space-y-6">
        {[...bySource.values()].map((ops) => (
          <div key={ops[0].source.slug} className="rounded-xl border bg-surface p-4">
            <p className="text-sm font-semibold">{ops[0].source.name}</p>
            <p className="mb-3 text-xs text-muted-foreground">{ops[0].source.description}</p>
            <ul className="space-y-3">
              {ops.map((o) => (
                <li key={o.id} className="rounded-lg border bg-card p-3 text-sm">
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {o.experience === 'firsthand' && <span className="rounded bg-scale-1/15 px-1.5 py-px font-medium text-scale-1">Author took this course</span>}
                    {o.experience === 'secondhand' && <span className="rounded bg-scale-3/15 px-1.5 py-px font-medium text-amber-700 dark:text-gold">Hearsay (author did not take it)</span>}
                    {(o.professor_name_raw || o.term_raw) && <span>As written: {[o.professor_name_raw, o.term_raw].filter(Boolean).join(' · ')}</span>}
                  </p>
                  <p className="whitespace-pre-line leading-relaxed">{o.body}</p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

export default function CoursePage() {
  const { slug } = useParams()
  const [sp, setSp] = useSearchParams()
  const course = useCourseBySlug(slug)
  const c = course.data ?? undefined
  const known = useKnownCourseCodes()
  const { data: terms } = useTerms()
  const { data: courseProfs } = useCourseProfessors(c?.id)
  const { data: offeringTerms } = useCourseOfferingTerms(c?.id)
  const { data: profSummary } = useProfessorSummaries(c?.id)

  const filter: StatsFilter = useMemo(
    () => ({
      professorId: sp.get('prof'),
      termId: sp.get('term'),
      academicYear: sp.get('year') ? Number(sp.get('year')) : null,
      quarter: (sp.get('quarter') as Quarter) || null,
      from: sp.get('from'),
      to: sp.get('to'),
    }),
    [sp],
  )
  const tab = sp.get('tab') ?? 'overview'
  const sort = sp.get('sort') ?? 'helpful'
  const stats = useCourseStats(c?.id, filter)
  const allStats = useCourseStats(c?.id)
  const reviews = useReviews({ courseId: c?.id, ...filter, sort, limit: 100 }, Boolean(c?.id))

  function set(key: string, v: string | null | undefined) {
    const next = new URLSearchParams(sp)
    if (!v || v === ANY) next.delete(key)
    else next.set(key, v)
    setSp(next, { replace: true })
  }

  const filtersActive = ['prof', 'term', 'year', 'quarter', 'from', 'to'].some((k) => sp.get(k))
  const selectedProf = courseProfs?.find((p) => p.professor_id === filter.professorId)

  // Terms that have either official offerings or reviews for this course.
  const termOptions = useMemo(() => {
    const ids = new Set(offeringTerms?.map((o) => o.term.id))
    return (terms ?? []).filter((t) => ids.has(t.id) || reviews.data?.some((r) => r.term_id === t.id))
  }, [terms, offeringTerms, reviews.data])
  const yearOptions = useMemo(() => [...new Set(termOptions.map((t) => t.academic_year_start))].sort((a, b) => b - a), [termOptions])

  if (course.isLoading) {
    return (
      <Container>
        <Skeleton className="h-6 w-24" />
        <Skeleton className="mt-3 h-10 w-2/3" />
        <Skeleton className="mt-6 h-64 w-full" />
      </Container>
    )
  }
  if (course.error) return <Container><ErrorState error={course.error} /></Container>
  if (!c) {
    return (
      <Container>
        <EmptyState icon={BookOpen} title="Course not found" action={<Button asChild><Link to="/courses">Browse courses</Link></Button>}>
          We could not find “{slug}”. It may not be in the catalogue for the departments we cover yet.
        </EmptyState>
      </Container>
    )
  }

  const s = stats.data
  const n = s?.review_count ?? 0
  const totalReviews = allStats.data?.review_count ?? 0
  const reviewHref = `/write-review?course=${c.id}${filter.professorId ? `&prof=${filter.professorId}` : ''}`

  return (
    <Container>
      <Link to="/courses" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> All courses
      </Link>

      <header className="flex flex-col gap-6 border-b pb-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-3xl">
          <p className="text-sm font-semibold text-primary">
            {c.code} · {c.department.name}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-balance">{c.title}</h1>
          <div className="mt-2 flex flex-wrap gap-2 text-sm text-muted-foreground">
            <span>{fmtUnits(c)}</span>·<span>{LEVEL_LABELS[c.level]}</span>·<span>Catalogue {c.catalogue_year}</span>
            {c.catalogue_url && (
              <>
                ·
                <a href={c.catalogue_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                  Official catalogue <ExternalLink className="size-3" />
                </a>
              </>
            )}
          </div>
          {c.description && <p className="mt-4 leading-relaxed text-muted-foreground">{c.description}</p>}
          {c.prerequisite_text && (
            <p className="mt-3 text-sm">
              <span className="font-medium">Prerequisites: </span>
              {c.prerequisite_text}
            </p>
          )}
          {!c.is_active && (
            <Alert className="mt-4">
              <Info className="size-4" />
              <AlertTitle>Not in the current catalogue</AlertTitle>
              <AlertDescription>This course was dropped from the latest catalogue. Existing reviews are kept for reference.</AlertDescription>
            </Alert>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-4 rounded-xl border bg-card p-5 lg:w-80">
          {allStats.isLoading ? (
            <Skeleton className="h-14" />
          ) : totalReviews ? (
            <BigScore value={allStats.data?.averages.overall} n={totalReviews} />
          ) : (
            <div>
              <p className="text-lg font-semibold">Not yet rated</p>
              <p className="text-sm text-muted-foreground">No student has reviewed this course yet.</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild className="flex-1">
              <Link to={reviewHref}>
                <PenSquare className="size-4" /> Write a review
              </Link>
            </Button>
            <BookmarkButton courseId={c.id} variant="full" />
          </div>
          <Button asChild variant="ghost" size="sm" className="justify-start text-muted-foreground">
            <Link to={`/compare?ids=${c.id}`}>
              <Scale className="size-4" /> Compare with other courses
            </Link>
          </Button>
        </div>
      </header>

      {/* Filters apply to stats AND reviews on every tab. */}
      {totalReviews > 0 && (
      <section aria-label="Filter reviews" className="sticky top-16 z-30 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-44 space-y-1">
            <Label className="text-xs text-muted-foreground">Professor</Label>
            <Select value={filter.professorId ?? ANY} onValueChange={(v) => set('prof', v)}>
              <SelectTrigger className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>All professors</SelectItem>
                {(courseProfs ?? []).map((p) => (
                  <SelectItem key={p.professor_id} value={p.professor_id}>
                    {p.professor_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Academic year</Label>
            <Select value={filter.academicYear ? String(filter.academicYear) : ANY} onValueChange={(v) => set('year', v)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any year</SelectItem>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {academicYearLabel(y)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Quarter</Label>
            <Select value={filter.quarter ?? ANY} onValueChange={(v) => set('quarter', v)}>
              <SelectTrigger className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any</SelectItem>
                {QUARTERS.map((q) => (
                  <SelectItem key={q.value} value={q.value}>
                    {q.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Specific term</Label>
            <Select value={filter.termId ?? ANY} onValueChange={(v) => set('term', v)}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any term</SelectItem>
                {termOptions.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="from" className="text-xs text-muted-foreground">Reviewed from</Label>
            <Input id="from" type="date" value={filter.from ?? ''} onChange={(e) => set('from', e.target.value)} className="w-40" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="to" className="text-xs text-muted-foreground">to</Label>
            <Input id="to" type="date" value={filter.to ?? ''} onChange={(e) => set('to', e.target.value)} className="w-40" />
          </div>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={() => setSp(tab === 'overview' ? {} : { tab })}>
              Clear filters
            </Button>
          )}
        </div>
        {filtersActive && (
          <p className="mt-2 text-xs text-muted-foreground">
            Showing statistics recalculated from {n} of {totalReviews} reviews
            {selectedProf && <> for {selectedProf.professor_name} teaching {c.code} only</>}.
            {selectedProf && ' Reviews with an unknown professor are excluded.'}
          </p>
        )}
      </section>
      )}

      <Tabs value={tab} onValueChange={(v) => set('tab', v === 'overview' ? null : v)} className="mt-6">
        <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="reviews">Reviews ({n})</TabsTrigger>
          <TabsTrigger value="professors">Professors</TabsTrigger>
          <TabsTrigger value="info">Course information</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-6">
          {stats.isLoading ? (
            <Skeleton className="h-80" />
          ) : stats.error ? (
            <ErrorState error={stats.error} />
          ) : n === 0 ? (
            <EmptyState icon={PenSquare} title={filtersActive ? 'No reviews match these filters' : 'Not yet rated'} action={<Button asChild><Link to={reviewHref}>Write the first review</Link></Button>}>
              {filtersActive ? 'Try clearing a filter to see more reviews.' : 'Ratings here come only from real student reviews. Share your experience to help others.'}
            </EmptyState>
          ) : (
            <>
              {filtersActive && (
                <div className="mb-6 flex items-center gap-4 rounded-xl border bg-card p-4">
                  <BigScore value={s?.averages.overall} n={n} />
                </div>
              )}
              {n < SMALL_SAMPLE && (
                <Alert className="mb-6">
                  <Info className="size-4" />
                  <AlertTitle>Small sample</AlertTitle>
                  <AlertDescription>Based on only {n} review{n === 1 ? '' : 's'}. Treat these numbers as a rough signal.</AlertDescription>
                </Alert>
              )}
              {s && <StatsOverview stats={s} />}
              {s?.last_review_at && (
                <p className="mt-6 text-xs text-muted-foreground">
                  Reviews submitted {fmtDate(s.first_review_at)} to {fmtDate(s.last_review_at)}. Course structure can change between terms; use the year filter to focus on recent experiences.
                </p>
              )}
            </>
          )}
          {profSummary && profSummary.length > 1 && !filter.professorId && (
            <section className="mt-10">
              <h3 className="mb-3 font-semibold">Professor comparison</h3>
              <ProfessorTable rows={profSummary} onSelect={(id) => set('prof', id)} selected={filter.professorId} />
            </section>
          )}
          <ExternalOpinionsSection courseId={c.id} />
        </TabsContent>

        <TabsContent value="reviews" className="mt-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <SampleSize n={n} />
            <Select value={sort} onValueChange={(v) => set('sort', v === 'helpful' ? null : v)}>
              <SelectTrigger className="w-48" aria-label="Sort reviews">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REVIEW_SORTS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {reviews.error ? (
            <ErrorState error={reviews.error} />
          ) : reviews.isLoading ? (
            <Skeleton className="h-48" />
          ) : reviews.data?.length ? (
            <div className="space-y-4">
              {reviews.data.map((r) => (
                <ReviewCard key={r.id} review={r} />
              ))}
            </div>
          ) : (
            <EmptyState icon={FileText} title="No reviews yet" action={<Button asChild><Link to={reviewHref}>Write a review</Link></Button>} />
          )}
          <p className="mt-6 text-xs text-muted-foreground">
            Votes rank reviews by helpfulness only. They never change the course’s ratings.
          </p>
        </TabsContent>

        <TabsContent value="professors" className="mt-6 space-y-8">
          <section>
            <h3 className="mb-1 font-semibold">Ratings by professor for {c.code}</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              Each row uses only reviews of that professor teaching this course. Reviews of the same professor in other courses are not included.
            </p>
            {profSummary?.length ? (
              <ProfessorTable rows={profSummary} onSelect={(id) => set('prof', id)} selected={filter.professorId} />
            ) : (
              <EmptyState icon={Users} title="No professor-specific reviews yet" />
            )}
          </section>
          <section>
            <h3 className="mb-1 font-semibold">Teaching history</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              From UCI Schedule of Classes history (via the Anteater API), kept separate from catalogue data. Missing someone?{' '}
              <Link to={`/write-review?course=${c.id}&request=professor`} className="text-primary hover:underline">
                Request a professor
              </Link>
              .
            </p>
            {courseProfs?.length ? (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {courseProfs.map((p) => {
                  const taught = offeringTerms?.filter((o) => o.professor_id === p.professor_id).sort((a, b) => b.term.sort_key - a.term.sort_key) ?? []
                  return (
                    <li key={p.professor_id} className="rounded-lg border p-3 text-sm">
                      <Link to={`/professors/${p.professor_id}`} className="font-medium hover:underline">
                        {p.professor_name}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {taught.length ? `${taught.length} term${taught.length === 1 ? '' : 's'} · most recent ${taught[0].term.label}` : 'Known from student reviews'}
                      </p>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <EmptyState title="No teaching history on file" />
            )}
          </section>
        </TabsContent>

        <TabsContent value="info" className="mt-6">
          <CourseInformation course={c} known={known.data ?? new Set()} />
        </TabsContent>
      </Tabs>
    </Container>
  )
}
