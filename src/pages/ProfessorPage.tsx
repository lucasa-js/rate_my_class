import { UserX } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SampleSize } from '@/components/common/Ratings'
import { EmptyState } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { useProfessor } from '@/lib/api'
import { coursePath, fmtRating } from '@/lib/format'

export default function ProfessorPage() {
  const { id } = useParams()
  const { data, isLoading } = useProfessor(id)
  if (isLoading) return <Container><Skeleton className="h-40" /></Container>
  if (!data?.prof) return <Container><EmptyState icon={UserX} title="Professor not found" /></Container>
  const { prof, courses } = data
  return (
    <Container className="max-w-4xl">
      <p className="text-sm text-muted-foreground">Professor</p>
      <h1 className="text-3xl font-semibold tracking-tight">{prof.name}</h1>
      <p className="mt-1 text-muted-foreground">{[prof.title, prof.department_name].filter(Boolean).join(' · ')}</p>
      <p className="mt-4 max-w-2xl text-sm text-muted-foreground">
        RateMyCourse focuses on courses. Ratings below are per course: each row uses only reviews of {prof.name} teaching that specific course, so
        an easy elective and a hard core class are never blended together.
      </p>
      <div className="mt-6 overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Course</TableHead>
              <TableHead className="text-right">Terms taught</TableHead>
              <TableHead>Most recent</TableHead>
              <TableHead className="text-right">Overall</TableHead>
              <TableHead className="text-right">Difficulty</TableHead>
              <TableHead className="text-right">Reviews</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {courses.map((c) => (
              <TableRow key={c.course_id}>
                <TableCell>
                  <Link to={`${coursePath(c.code)}?prof=${prof.id}`} className="font-medium text-primary hover:underline">
                    {c.code}
                  </Link>
                  <span className="ml-2 text-muted-foreground">{c.title}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{c.terms_taught || '–'}</TableCell>
                <TableCell>{c.latest_term ?? '–'}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtRating(c.avg_overall)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtRating(c.avg_difficulty)}</TableCell>
                <TableCell className="text-right">
                  <SampleSize n={c.review_count} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Teaching history: {prof.source === 'schedule_of_classes' ? 'UCI Schedule of Classes history (via the Anteater API).' : 'added by a RateMyCourse administrator.'}
      </p>
    </Container>
  )
}
