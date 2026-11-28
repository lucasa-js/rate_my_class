import { Clock, MessageSquare } from 'lucide-react'
import { Link } from 'react-router'
import { Stars, ScalePill } from '@/components/common/Ratings'
import { TagChip } from '@/components/common/TagChip'
import { coursePath, fmtRating, fmtUnits, num } from '@/lib/format'
import type { CourseCard as CourseCardT } from '@/lib/types'
import { BookmarkButton } from './BookmarkButton'

export function CourseCard({ course, compact }: { course: CourseCardT; compact?: boolean }) {
  const rated = course.review_count > 0
  const hours = num(course.avg_hours_per_week)
  return (
    <Link
      to={coursePath(course.code)}
      className="group flex h-full flex-col rounded-xl border bg-card p-4 shadow-xs transition hover:-translate-y-px hover:border-primary/40 hover:shadow-md focus-visible:ring-4 focus-visible:ring-primary/20 focus-visible:outline-none"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-primary">{course.code}</p>
          <h3 className="mt-0.5 line-clamp-2 font-medium leading-snug">{course.title}</h3>
        </div>
        <BookmarkButton courseId={course.id} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {course.department_name} · {fmtUnits(course)}
      </p>

      <div className="mt-auto pt-4">
        {rated ? (
          <>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold tabular-nums">{fmtRating(course.avg_overall)}</span>
              <Stars value={course.avg_overall} size={14} />
              <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                <MessageSquare className="size-3" />
                {course.review_count}
              </span>
            </div>
            {!compact && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <ScalePill kind="difficulty" value={course.avg_difficulty} />
                <ScalePill kind="workload" value={course.avg_workload} />
                {hours !== null && (
                  <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                    <Clock className="size-3" />
                    {hours.toFixed(1)} h/wk
                  </span>
                )}
              </div>
            )}
            {!compact && course.top_tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {course.top_tags.map((t) => (
                  <TagChip key={t} label={t} className="py-0.5 text-[11px]" />
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">Not yet rated. Be the first to review it.</p>
        )}
      </div>
    </Link>
  )
}
