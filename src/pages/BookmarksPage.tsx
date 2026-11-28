import { Bookmark } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CourseCard } from '@/components/course/CourseCard'
import { EmptyState, PageHeader } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { useBookmarks, useCoursesByIds } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'

export default function BookmarksPage() {
  const { user } = useAuth()
  const { data: bookmarks, isLoading } = useBookmarks(user?.id)
  const ids = bookmarks?.map((b) => b.course_id) ?? []
  const { data: cards } = useCoursesByIds(ids)
  const ordered = ids.map((id) => cards?.find((c) => c.id === id)).filter(Boolean)
  return (
    <Container>
      <PageHeader title="Bookmarks" description="Courses you saved for later.">
        {ids.length > 1 && (
          <Button asChild variant="outline">
            <Link to={`/compare?ids=${ids.slice(0, 4).join(',')}`}>Compare {Math.min(4, ids.length)} bookmarks</Link>
          </Button>
        )}
      </PageHeader>
      {isLoading ? (
        <Skeleton className="h-48" />
      ) : ordered.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ordered.map((c) => (
            <CourseCard key={c!.id} course={c!} />
          ))}
        </div>
      ) : (
        <EmptyState icon={Bookmark} title="No bookmarks yet" action={<Button asChild><Link to="/courses">Browse courses</Link></Button>}>
          Tap the bookmark icon on any course to save it here.
        </EmptyState>
      )}
    </Container>
  )
}
