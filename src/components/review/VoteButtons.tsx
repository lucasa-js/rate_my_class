import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { toast } from 'sonner'
import { useVote } from '@/lib/api'
import { friendlyError } from '@/lib/supabase'
import type { ReviewFeedItem } from '@/lib/types'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

/** Helpfulness voting. Votes measure helpfulness, not agreement, and never change ratings. */
export function VoteButtons({ review }: { review: ReviewFeedItem }) {
  const { user } = useAuth()
  const vote = useVote()
  const disabled = review.is_mine

  function cast(value: 1 | -1) {
    if (!user) {
      toast('Sign in to vote on reviews')
      return
    }
    if (review.is_mine) return
    vote.mutate({ reviewId: review.id, userId: user.id, value, current: review.my_vote }, { onError: (e) => toast.error(friendlyError(e)) })
  }

  const btn = 'inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50'
  return (
    <div className="flex items-center gap-1" aria-label="Was this review helpful?">
      <span className="mr-1 hidden text-xs text-muted-foreground sm:inline">Helpful?</span>
      <button
        type="button"
        className={cn(btn, review.my_vote === 1 ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}
        onClick={() => cast(1)}
        disabled={disabled}
        aria-pressed={review.my_vote === 1}
        aria-label={`Helpful (${review.upvotes})`}
        title={disabled ? 'You cannot vote on your own review' : 'Helpful'}
      >
        <ThumbsUp className="size-3.5" />
        <span className="tabular-nums">{review.upvotes}</span>
      </button>
      <button
        type="button"
        className={cn(btn, review.my_vote === -1 ? 'bg-destructive/10 text-destructive' : 'text-muted-foreground hover:bg-muted')}
        onClick={() => cast(-1)}
        disabled={disabled}
        aria-pressed={review.my_vote === -1}
        aria-label={`Not helpful (${review.downvotes})`}
        title={disabled ? 'You cannot vote on your own review' : 'Not helpful'}
      >
        <ThumbsDown className="size-3.5" />
        <span className="tabular-nums">{review.downvotes}</span>
      </button>
      <span className={cn('ml-1 text-xs font-medium tabular-nums', review.helpfulness_score > 0 ? 'text-primary' : 'text-muted-foreground')} title="Net helpfulness">
        {review.helpfulness_score > 0 ? '+' : ''}
        {review.helpfulness_score}
      </span>
    </div>
  )
}
