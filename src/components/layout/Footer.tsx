import { Link } from 'react-router'
import { Logo } from './Logo'

export function Footer() {
  return (
    <footer className="mt-16 border-t bg-surface">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[2fr_1fr_1fr]">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-md text-sm text-muted-foreground">
            RateMyCourse is an independent, student-built platform. It is not affiliated with, sponsored by, or endorsed by the
            University of California, Irvine. Course descriptions come from the official UCI General Catalogue; reviews are
            the opinions of individual students.
          </p>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Explore</h3>
          <ul className="space-y-1.5 text-sm text-muted-foreground">
            <li><Link className="hover:text-foreground" to="/courses">Browse courses</Link></li>
            <li><Link className="hover:text-foreground" to="/compare">Compare courses</Link></li>
            <li><Link className="hover:text-foreground" to="/write-review">Write a review</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">About</h3>
          <ul className="space-y-1.5 text-sm text-muted-foreground">
            <li><Link className="hover:text-foreground" to="/about">How ratings work</Link></li>
            <li><Link className="hover:text-foreground" to="/about#guidelines">Review guidelines</Link></li>
            <li><Link className="hover:text-foreground" to="/about#data">Data sources</Link></li>
            <li><Link className="hover:text-foreground" to="/about#privacy">Privacy</Link></li>
          </ul>
        </div>
      </div>
    </footer>
  )
}
