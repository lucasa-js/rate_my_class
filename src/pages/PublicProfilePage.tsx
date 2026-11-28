import { BadgeCheck, UserX } from 'lucide-react'
import { useParams } from 'react-router'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { UserAvatar } from '@/components/layout/Navbar'
import { ReviewCard } from '@/components/review/ReviewCard'
import { usePublicProfile, useReviews } from '@/lib/api'
import { fmtDate } from '@/lib/format'

export default function PublicProfilePage() {
  const { username } = useParams()
  const { data: p, isLoading } = usePublicProfile(username)
  const reviews = useReviews({ authorId: p?.id, sort: 'recent' }, Boolean(p?.id))
  if (isLoading) return <Container><Skeleton className="h-40" /></Container>
  if (!p) return <Container><EmptyState icon={UserX} title="User not found" /></Container>
  return (
    <Container className="max-w-4xl">
      <section className="flex items-start gap-5 rounded-2xl border bg-card p-6">
        <UserAvatar username={p.username} url={p.avatar_url} className="size-16" />
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            @{p.username}
            {p.has_verified_school_email && (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary" title="Verified ownership of a university email address; not proof of enrollment.">
                <BadgeCheck className="size-3.5" /> {p.verified_university_short_name} email verified
              </span>
            )}
          </h1>
          <p className="text-sm text-muted-foreground">
            {[p.university_short_name, p.major, p.graduation_year && `Class of ${p.graduation_year}`].filter(Boolean).join(' · ')}
          </p>
          {p.bio && <p className="pt-1 text-sm">{p.bio}</p>}
          <p className="pt-1 text-xs text-muted-foreground">
            Joined {fmtDate(p.created_at)} · {p.public_review_count} public reviews · {p.helpful_votes_received} helpful votes received
          </p>
        </div>
      </section>
      <h2 className="mb-3 mt-8 text-lg font-semibold">Reviews</h2>
      {reviews.data?.length ? (
        <div className="space-y-4">
          {reviews.data.map((r) => (
            <ReviewCard key={r.id} review={r} showCourse />
          ))}
        </div>
      ) : (
        <EmptyState title="No public reviews" />
      )}
    </Container>
  )
}
