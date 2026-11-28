import { useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Clock, Pencil, Trash2 } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Stars, ScalePill } from '@/components/common/Ratings'
import { TagChip } from '@/components/common/TagChip'
import { UserAvatar } from '@/components/layout/Navbar'
import { useTags } from '@/lib/api'
import { PROMPTS, TRI_QUESTIONS } from '@/lib/constants'
import { coursePath, fmtDate, num } from '@/lib/format'
import { friendlyError, supabase } from '@/lib/supabase'
import type { ReviewFeedItem } from '@/lib/types'
import { ReportDialog } from './ReportDialog'
import { VoteButtons } from './VoteButtons'

const triLabel = { yes: 'Yes', no: 'No', na: 'N/A' } as const

export function ReviewCard({ review, showCourse }: { review: ReviewFeedItem; showCourse?: boolean }) {
  const { data: tags } = useTags()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const tagLabel = (slug: string) => tags?.find((t) => t.slug === slug)?.label ?? slug
  const hours = num(review.hours_per_week)
  const answered = TRI_QUESTIONS.filter((q) => review[q.key])

  async function remove() {
    if (!confirm('Delete this review? This cannot be undone.')) return
    const { error } = await supabase.from('reviews').delete().eq('id', review.id)
    if (error) return toast.error(friendlyError(error))
    toast.success('Review deleted')
    qc.invalidateQueries()
  }

  return (
    <article className="rounded-xl border bg-card p-5 shadow-xs">
      <header className="flex flex-wrap items-start gap-3">
        <UserAvatar username={review.is_anonymous ? '?' : review.author_username} url={review.author_avatar_url} className="size-9" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            {review.is_anonymous || !review.author_username ? (
              <span className="font-medium">Anonymous student</span>
            ) : (
              <Link to={`/u/${review.author_username}`} className="font-medium hover:underline">
                @{review.author_username}
              </Link>
            )}
            {review.author_has_verified_school_email && (
              <span className="inline-flex items-center gap-0.5 text-xs text-primary" title="This reviewer verified ownership of a UCI email address. It does not verify enrollment in the course.">
                <BadgeCheck className="size-3.5" /> UCI email verified
              </span>
            )}
            {review.is_mine && <span className="rounded bg-accent px-1.5 py-px text-[11px] font-semibold text-accent-foreground">Your review</span>}
          </div>
          <p className="text-xs text-muted-foreground">
            {showCourse && (
              <>
                <Link to={coursePath(review.course_code)} className="font-medium text-primary hover:underline">
                  {review.course_code}
                </Link>{' '}
                ·{' '}
              </>
            )}
            {review.professor_name ? (
              <Link to={`/professors/${review.professor_id}`} className="hover:underline">
                {review.professor_name}
              </Link>
            ) : (
              'Professor not specified'
            )}{' '}
            · {review.term_label} · Posted {fmtDate(review.created_at)}
            {review.edited_at && ' · edited'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Stars value={review.overall_rating} size={15} />
          <span className="text-sm font-semibold tabular-nums">{review.overall_rating}.0</span>
        </div>
      </header>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <ScalePill kind="difficulty" value={review.difficulty_rating} />
        <ScalePill kind="workload" value={review.workload_rating} />
        {hours !== null && (
          <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
            <Clock className="size-3" /> {hours} h/wk outside class
          </span>
        )}
        {review.teaching_quality_rating && (
          <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">Teaching {review.teaching_quality_rating}/5</span>
        )}
      </div>

      {review.body && <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed">{review.body}</p>}

      {PROMPTS.filter((p) => review.prompt_responses?.[p.key]).map((p) => (
        <div key={p.key} className="mt-3">
          <p className="text-xs font-semibold text-muted-foreground">{p.label}</p>
          <p className="whitespace-pre-line text-sm leading-relaxed">{review.prompt_responses[p.key]}</p>
        </div>
      ))}

      {answered.length > 0 && (
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
          {answered.map((q) => (
            <div key={q.key} className="flex justify-between gap-2 border-b border-dashed py-1">
              <dt className="text-muted-foreground">{q.short}</dt>
              <dd className="font-medium">{triLabel[review[q.key]!]}</dd>
            </div>
          ))}
        </dl>
      )}

      {review.tag_slugs.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {review.tag_slugs.map((s) => (
            <TagChip key={s} label={tagLabel(s)} />
          ))}
        </div>
      )}

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <VoteButtons review={review} />
        <div className="flex items-center gap-1">
          {review.is_mine ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => navigate(`/write-review?edit=${review.id}`)}>
                <Pencil className="size-3.5" /> Edit
              </Button>
              <Button variant="ghost" size="sm" className="text-destructive" onClick={remove}>
                <Trash2 className="size-3.5" /> Delete
              </Button>
            </>
          ) : (
            <ReportDialog reviewId={review.id} />
          )}
        </div>
      </footer>
    </article>
  )
}
