import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { Container } from '@/components/layout/Layout'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/hooks/useAuth'
import { EmptyState } from './States'
import { ShieldAlert } from 'lucide-react'

export function RequireAuth({ children, staff }: { children: ReactNode; staff?: boolean }) {
  const { user, loading, isStaff } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <Container>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-4 h-64 w-full" />
      </Container>
    )
  }
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (staff && !isStaff) {
    return (
      <Container>
        <EmptyState icon={ShieldAlert} title="Staff only">
          This area is limited to moderators and administrators. Access is also enforced by the database.
        </EmptyState>
      </Container>
    )
  }
  return <>{children}</>
}
