import { ArrowRight, BarChart3, GraduationCap, PenSquare, Scale, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CourseCard } from '@/components/course/CourseCard'
import { SearchBox } from '@/components/common/SearchBox'
import { EmptyState, ErrorState } from '@/components/common/States'
import { ReviewCard } from '@/components/review/ReviewCard'
import { useDepartments, useHomeHighlights, useRecentReviews } from '@/lib/api'
import type { CourseCard as CourseCardT } from '@/lib/types'

function Section({ title, description, children, href }: { title: string; description?: string; children: ReactNode; href?: string }) {
  return (
    <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {href && (
          <Link to={href} className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">
            View all <ArrowRight className="size-3.5" />
          </Link>
        )}
      </div>
      {children}
    </section>
  )
}

function CourseGrid({ courses, loading, empty }: { courses?: CourseCardT[]; loading: boolean; empty: string }) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-44" />
        ))}
      </div>
    )
  }
  if (!courses?.length) return <EmptyState title={empty} className="py-8" />
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {courses.map((c) => (
        <CourseCard key={c.id} course={c} />
      ))}
    </div>
  )
}

export default function HomePage() {
  const { data: depts } = useDepartments()
  const home = useHomeHighlights()
  const recent = useRecentReviews(4)
  const h = home.data

  return (
    <>
      <section className="border-b bg-surface">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-[3fr_2fr] lg:items-center">
          <div>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
              <span className="size-1.5 rounded-full bg-gold" /> UCI · ICS, CS, Informatics & Software Engineering
            </p>
            <h1 className="max-w-2xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">Know your courses before you enroll.</h1>
            <p className="mt-4 max-w-xl text-lg text-muted-foreground">
              Explore honest course reviews from UCI students. Compare workload, difficulty, professors, and more to build a better schedule.
            </p>
            <SearchBox size="lg" className="mt-8 max-w-2xl" />
            <div className="mt-4 flex flex-wrap gap-2 text-sm text-muted-foreground">
              <span>Popular searches:</span>
              {['ICS 33', 'ICS 46', 'CS 161', 'ICS 6B', 'CS 178'].map((q) => (
                <Link key={q} to={`/courses?q=${encodeURIComponent(q)}`} className="rounded-md border bg-card px-2 py-0.5 hover:border-primary/40 hover:text-foreground">
                  {q}
                </Link>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 lg:grid-cols-1">
            {[
              { icon: GraduationCap, label: 'Courses from the 2026–27 catalogue', value: h?.totals.courses },
              { icon: Users, label: 'Professors with teaching history', value: h?.totals.professors },
              { icon: BarChart3, label: 'Student reviews', value: h?.totals.reviews },
            ].map((s) => (
              <div key={s.label} className="flex items-center gap-3 rounded-xl border bg-card p-4">
                <s.icon className="hidden size-5 shrink-0 text-primary sm:block" />
                <div>
                  <p className="text-2xl font-semibold tabular-nums">{s.value === undefined ? '…' : s.value.toLocaleString()}</p>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Section title="Browse by department">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(depts ?? []).map((d) => (
            <Link key={d.id} to={`/courses?dept=${d.id}`} className="group rounded-xl border bg-card p-4 transition hover:border-primary/40 hover:shadow-sm">
              <p className="text-sm font-semibold text-primary">
                {d.code}
                {d.aliases.length > 0 && <span className="ml-2 font-normal text-muted-foreground">({d.aliases[0]})</span>}
              </p>
              <p className="mt-0.5 font-medium">{d.name}</p>
              <span className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground group-hover:text-primary">
                See courses <ArrowRight className="size-3" />
              </span>
            </Link>
          ))}
        </div>
      </Section>

      {home.error ? (
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <ErrorState error={home.error} />
        </div>
      ) : (
        <>
          <Section title="Popular courses" description="Most reviewed by students" href="/courses?sort=most_reviewed">
            <CourseGrid courses={h?.popular} loading={home.isLoading} empty="No reviews yet. Popular courses will appear here once students start reviewing." />
          </Section>
          <Section title="Highest rated" description="Minimum of 3 reviews" href="/courses?sort=highest_rated&minReviews=3">
            <CourseGrid courses={h?.highest_rated} loading={home.isLoading} empty="Courses need at least 3 reviews to appear here." />
          </Section>
          <Section title="Most challenging" description="Highest average difficulty, minimum of 3 reviews. Challenging is not the same as bad." href="/courses?sort=hardest&minReviews=3">
            <CourseGrid courses={h?.most_challenging} loading={home.isLoading} empty="Courses need at least 3 reviews to appear here." />
          </Section>
          <Section title="Recently reviewed" href="/courses?sort=most_reviewed">
            <CourseGrid courses={h?.recently_reviewed} loading={home.isLoading} empty="No courses have been reviewed yet." />
          </Section>
        </>
      )}

      <Section title="Latest reviews">
        {recent.data?.length ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {recent.data.map((r) => (
              <ReviewCard key={r.id} review={r} showCourse />
            ))}
          </div>
        ) : (
          <EmptyState icon={PenSquare} title="No reviews yet">
            Every rating on RateMyCourse comes from a real student review. Yours could be the first.
          </EmptyState>
        )}
      </Section>

      <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="flex flex-col items-start gap-6 rounded-2xl bg-brand-dark p-8 text-white md:flex-row md:items-center md:justify-between dark:bg-secondary">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Took a course recently?</h2>
            <p className="mt-1 max-w-xl text-white/80 dark:text-muted-foreground">
              A five-minute review helps the next student plan a manageable quarter. You can post anonymously.
            </p>
          </div>
          <div className="flex gap-2">
            <Button asChild className="bg-gold text-[#111] hover:bg-gold/90">
              <Link to="/write-review">
                <PenSquare className="size-4" /> Write a review
              </Link>
            </Button>
            <Button asChild variant="outline" className="border-white/30 bg-transparent text-white hover:bg-white/10 dark:text-foreground">
              <Link to="/compare">
                <Scale className="size-4" /> Compare courses
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  )
}
