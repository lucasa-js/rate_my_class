import { Outlet, ScrollRestoration } from 'react-router'
import { isSupabaseConfigured } from '@/lib/supabase'
import { Footer } from './Footer'
import { Navbar } from './Navbar'

export function Layout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      {!isSupabaseConfigured && (
        <div className="bg-accent px-4 py-2 text-center text-sm text-accent-foreground">
          Supabase is not configured. Copy <code>.env.example</code> to <code>.env.local</code> and add your project URL and anon key.
        </div>
      )}
      <Navbar />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration />
    </div>
  )
}

export function Container({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 ${className}`}>{children}</div>
}
