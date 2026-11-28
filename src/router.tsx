import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter } from 'react-router'
import { RequireAuth } from '@/components/common/RequireAuth'
import { Layout } from '@/components/layout/Layout'
import { Skeleton } from '@/components/ui/skeleton'
import HomePage from '@/pages/HomePage'

const BrowsePage = lazy(() => import('@/pages/BrowsePage'))
const CoursePage = lazy(() => import('@/pages/CoursePage'))
const WriteReviewPage = lazy(() => import('@/pages/WriteReviewPage'))
const ComparePage = lazy(() => import('@/pages/ComparePage'))
const BookmarksPage = lazy(() => import('@/pages/BookmarksPage'))
const ProfilePage = lazy(() => import('@/pages/ProfilePage'))
const PublicProfilePage = lazy(() => import('@/pages/PublicProfilePage'))
const SettingsPage = lazy(() => import('@/pages/SettingsPage'))
const ProfessorPage = lazy(() => import('@/pages/ProfessorPage'))
const AboutPage = lazy(() => import('@/pages/AboutPage'))
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'))
const LoginPage = lazy(() => import('@/pages/auth/LoginPage'))
const SignupPage = lazy(() => import('@/pages/auth/SignupPage'))
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('@/pages/auth/ResetPasswordPage'))
const AdminPage = lazy(() => import('@/pages/admin/AdminPage'))

function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl space-y-4 px-6 py-10">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-40 w-full" />
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

const l = (node: ReactNode) => <Lazy>{node}</Lazy>

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/courses', element: l(<BrowsePage />) },
      { path: '/courses/:slug', element: l(<CoursePage />) },
      { path: '/professors/:id', element: l(<ProfessorPage />) },
      { path: '/compare', element: l(<ComparePage />) },
      { path: '/write-review', element: l(<RequireAuth><WriteReviewPage /></RequireAuth>) },
      { path: '/bookmarks', element: l(<RequireAuth><BookmarksPage /></RequireAuth>) },
      { path: '/profile', element: l(<RequireAuth><ProfilePage /></RequireAuth>) },
      { path: '/settings', element: l(<RequireAuth><SettingsPage /></RequireAuth>) },
      { path: '/u/:username', element: l(<PublicProfilePage />) },
      { path: '/admin', element: l(<RequireAuth staff><AdminPage /></RequireAuth>) },
      { path: '/about', element: l(<AboutPage />) },
      { path: '/login', element: l(<LoginPage />) },
      { path: '/signup', element: l(<SignupPage />) },
      { path: '/forgot-password', element: l(<ForgotPasswordPage />) },
      { path: '/reset-password', element: l(<ResetPasswordPage />) },
      { path: '*', element: l(<NotFoundPage />) },
    ],
  },
])
