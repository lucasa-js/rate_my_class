import { Bookmark } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useBookmarks, useToggleBookmark } from '@/lib/api'
import { friendlyError } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

export function BookmarkButton({ courseId, variant = 'icon' }: { courseId: string; variant?: 'icon' | 'full' }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { data } = useBookmarks(user?.id)
  const toggle = useToggleBookmark(user?.id)
  const bookmarked = Boolean(data?.some((b) => b.course_id === courseId))

  function onClick(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!user) {
      toast('Sign in to bookmark courses', { action: { label: 'Sign in', onClick: () => navigate('/login') } })
      return
    }
    toggle.mutate(
      { courseId, bookmarked },
      {
        onSuccess: () => toast.success(bookmarked ? 'Removed from bookmarks' : 'Bookmarked'),
        onError: (err) => toast.error(friendlyError(err)),
      },
    )
  }

  const label = bookmarked ? 'Remove bookmark' : 'Bookmark course'
  if (variant === 'full') {
    return (
      <Button variant="outline" onClick={onClick} disabled={toggle.isPending} aria-pressed={bookmarked}>
        <Bookmark className={cn('size-4', bookmarked && 'fill-primary text-primary')} />
        {bookmarked ? 'Bookmarked' : 'Bookmark'}
      </Button>
    )
  }
  return (
    <Button variant="ghost" size="icon" onClick={onClick} disabled={toggle.isPending} aria-label={label} aria-pressed={bookmarked} title={label} className="size-8 shrink-0">
      <Bookmark className={cn('size-4', bookmarked && 'fill-primary text-primary')} />
    </Button>
  )
}
