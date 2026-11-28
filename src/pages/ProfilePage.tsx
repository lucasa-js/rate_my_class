import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, Bookmark, EyeOff, MailWarning, PenSquare, Settings, ThumbsUp } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Stars } from '@/components/common/Ratings'
import { EmptyState } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { UserAvatar } from '@/components/layout/Navbar'
import { useBookmarks, useMyReviews } from '@/lib/api'
import { coursePath, fmtDate } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { PublicProfile } from '@/lib/types'
import { useAuth } from '@/hooks/useAuth'

export default function ProfilePage() {
  const { user, profile } = useAuth()
  const reviews = useMyReviews(user?.id)
  const { data: bookmarks } = useBookmarks(user?.id)
  const pub = useQuery({
    queryKey: ['public-profile-by-id', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => (await supabase.from('public_profiles').select('*').eq('id', user!.id).maybeSingle()).data as PublicProfile | null,
  })

  if (!profile) return <Container><Skeleton className="h-40" /></Container>

  return (
    <Container className="max-w-4xl">
      <section className="flex flex-col gap-6 rounded-2xl border bg-card p-6 sm:flex-row sm:items-start">
        <UserAvatar username={profile.username} url={profile.avatar_url} className="size-20 text-lg" />
        <div className="flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">@{profile.username}</h1>
            {profile.verified_university_id ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                <BadgeCheck className="size-3.5" /> UCI email verified
              </span>
            ) : profile.email_verified ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Email verified</span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                <MailWarning className="size-3.5" /> Email not verified
              </span>
            )}
            {profile.role !== 'student' && <span className="rounded-full bg-brand-dark px-2 py-0.5 text-xs font-medium text-white capitalize dark:text-background">{profile.role}</span>}
          </div>
          <p className="text-sm text-muted-foreground">
            {[pub.data?.university_short_name, profile.major, profile.graduation_year && `Class of ${profile.graduation_year}`].filter(Boolean).join(' · ') || 'Add your major and graduation year in settings.'}
          </p>
          {profile.bio && <p className="text-sm">{profile.bio}</p>}
          <p className="text-xs text-muted-foreground">
            The verified badge means you proved you own a UCI email address. It does not confirm enrollment or that you took a course.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/settings">
                <Settings className="size-4" /> Edit profile & account
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/u/${profile.username}`}>View public profile</Link>
            </Button>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-3 text-center sm:w-64 sm:grid-cols-1 sm:text-left">
          <div className="rounded-lg bg-surface p-3">
            <dt className="text-xs text-muted-foreground">Reviews</dt>
            <dd className="text-xl font-semibold tabular-nums">{reviews.data?.length ?? '…'}</dd>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <dt className="flex items-center gap-1 text-xs text-muted-foreground sm:justify-start">
              <ThumbsUp className="size-3" /> Helpful votes
            </dt>
            <dd className="text-xl font-semibold tabular-nums">{pub.data?.helpful_votes_received ?? '…'}</dd>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <Bookmark className="size-3" /> Bookmarks
            </dt>
            <dd className="text-xl font-semibold tabular-nums">
              <Link to="/bookmarks" className="hover:underline">
                {bookmarks?.length ?? '…'}
              </Link>
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Your reviews</h2>
          <Button asChild size="sm">
            <Link to="/write-review">
              <PenSquare className="size-4" /> Write a review
            </Link>
          </Button>
        </div>
        {reviews.isLoading ? (
          <Skeleton className="h-32" />
        ) : reviews.data?.length ? (
          <ul className="divide-y rounded-xl border">
            {reviews.data.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={coursePath(r.course.code)} className="font-medium text-primary hover:underline">
                      {r.course.code}
                    </Link>
                    <Stars value={r.overall_rating} size={13} />
                    {r.is_anonymous && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <EyeOff className="size-3" /> Anonymous
                      </span>
                    )}
                    {r.status !== 'published' && <span className="rounded bg-destructive/10 px-1.5 text-xs text-destructive">Hidden by a moderator</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {r.professor?.name ?? 'Professor not specified'} · {r.term.label} · {fmtDate(r.created_at)}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm">{r.body}</p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to={`/write-review?edit=${r.id}`}>Edit</Link>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={PenSquare} title="You haven’t written any reviews yet" />
        )}
        <p className="mt-2 text-xs text-muted-foreground">Anonymous reviews are listed here only for you. They never appear on your public profile.</p>
      </section>
    </Container>
  )
}
