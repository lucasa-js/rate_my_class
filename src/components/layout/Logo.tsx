import { Link } from 'react-router'

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="RateMyCourse home">
      <span className="flex size-8 items-center justify-center whitespace-nowrap rounded-lg bg-primary text-[13px] font-bold leading-none tracking-tight text-primary-foreground">
        R<span className="text-gold">M</span>
      </span>
      <span className="hidden sm:inline">
        RateMy<span className="text-primary">Course</span>
      </span>
    </Link>
  )
}
