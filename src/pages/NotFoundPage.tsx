import { Compass } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'

export default function NotFoundPage() {
  return (
    <Container>
      <EmptyState icon={Compass} title="Page not found" action={<Button asChild><Link to="/">Go home</Link></Button>}>
        That page does not exist. Try searching for a course instead.
      </EmptyState>
    </Container>
  )
}
