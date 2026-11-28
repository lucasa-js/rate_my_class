import { Star } from 'lucide-react'
import { SMALL_SAMPLE } from '@/lib/constants'
import { fmtRating, num } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Five stars with fractional fill. */
export function Stars({ value, size = 16, className }: { value: number | string | null | undefined; size?: number; className?: string }) {
  const v = num(value)
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} role="img" aria-label={v === null ? 'Not yet rated' : `${v.toFixed(1)} out of 5 stars`}>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = v === null ? 0 : Math.max(0, Math.min(1, v - i))
        return (
          <span key={i} className="relative inline-block" style={{ width: size, height: size }}>
            <Star className="absolute inset-0 text-border" style={{ width: size, height: size }} fill="currentColor" strokeWidth={0} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <Star className="text-gold" style={{ width: size, height: size }} fill="currentColor" strokeWidth={0} />
            </span>
          </span>
        )
      })}
    </span>
  )
}

/** Colour for intensity scales (difficulty/workload). Green → red, not good → bad. */
export function scaleColor(v: number | null) {
  if (v === null) return 'var(--muted-foreground)'
  const idx = Math.min(5, Math.max(1, Math.round(v)))
  return `var(--scale-${idx})`
}

const INTENSITY_WORDS = ['Very light', 'Light', 'Moderate', 'Heavy', 'Very heavy']
const DIFFICULTY_WORDS = ['Very easy', 'Easy', 'Moderate', 'Hard', 'Very hard']

export function intensityWord(v: number | null, kind: 'difficulty' | 'workload') {
  if (v === null) return 'No data'
  const words = kind === 'difficulty' ? DIFFICULTY_WORDS : INTENSITY_WORDS
  return words[Math.min(4, Math.max(0, Math.round(v) - 1))]
}

/** Compact pill for difficulty / workload. */
export function ScalePill({ value, kind, className }: { value: number | string | null | undefined; kind: 'difficulty' | 'workload'; className?: string }) {
  const v = num(value)
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums', className)}
      title={`${kind === 'difficulty' ? 'Difficulty' : 'Workload'}: ${intensityWord(v, kind)}`}
    >
      <span className="size-2 rounded-full" style={{ background: scaleColor(v) }} aria-hidden />
      <span className="text-muted-foreground">{kind === 'difficulty' ? 'Difficulty' : 'Workload'}</span>
      <span>{fmtRating(v)}</span>
    </span>
  )
}

/** Horizontal bar for a 1–5 category. */
export function RatingBar({
  label,
  value,
  count,
  neutral,
  hint,
}: {
  label: string
  value: number | string | null | undefined
  count?: number
  neutral?: boolean
  hint?: string
}) {
  const v = num(value)
  const pct = v === null ? 0 : ((v - 1) / 4) * 100
  return (
    <div className="grid grid-cols-[minmax(7rem,10rem)_1fr_auto] items-center gap-3 text-sm">
      <span className="truncate text-muted-foreground" title={hint}>
        {label}
      </span>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={1} aria-valuemax={5} aria-valuenow={v ?? undefined} aria-label={label}>
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${Math.max(pct, v === null ? 0 : 3)}%`, background: neutral ? scaleColor(v) : 'var(--primary)' }}
        />
      </div>
      <span className="w-16 text-right tabular-nums">
        {fmtRating(v)}
        {count !== undefined && <span className="ml-1 text-xs text-muted-foreground">({count})</span>}
      </span>
    </div>
  )
}

/** Percentage bar, e.g. "Would recommend 78% (n = 23)". */
export function PercentBar({ label, pct, n }: { label: string; pct: number | string | null | undefined; n: number }) {
  const p = num(pct)
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">
          {p === null ? '–' : `${Math.round(p)}%`}
          <span className="ml-1 text-xs font-normal text-muted-foreground">n = {n}</span>
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${p ?? 0}%` }} />
      </div>
    </div>
  )
}

/** Histogram for a 1–5 distribution. */
export function Histogram({ data, label = 'Overall rating distribution' }: { data: { rating: number; count: number }[]; label?: string }) {
  const max = Math.max(1, ...data.map((d) => d.count))
  const total = data.reduce((s, d) => s + d.count, 0)
  return (
    <figure aria-label={label} className="space-y-1.5">
      {[...data].reverse().map((d) => (
        <div key={d.rating} className="grid grid-cols-[2.5rem_1fr_3rem] items-center gap-2 text-sm">
          <span className="flex items-center gap-1 tabular-nums text-muted-foreground">
            {d.rating}
            <Star className="size-3 text-gold" fill="currentColor" strokeWidth={0} />
          </span>
          <div className="h-3 overflow-hidden rounded bg-muted">
            <div className="h-full rounded bg-primary/80 transition-[width] duration-500" style={{ width: `${(d.count / max) * 100}%` }} />
          </div>
          <span className="text-right tabular-nums text-muted-foreground">
            {d.count}
            <span className="sr-only"> of {total}</span>
          </span>
        </div>
      ))}
    </figure>
  )
}

/** Sample-size note: smaller samples are visibly flagged. */
export function SampleSize({ n, className }: { n: number; className?: string }) {
  const small = n > 0 && n < SMALL_SAMPLE
  return (
    <span className={cn('text-xs text-muted-foreground', className)} title={small ? 'Small sample: treat with caution' : undefined}>
      {n === 0 ? 'No reviews' : `${n} review${n === 1 ? '' : 's'}`}
      {small && <span className="ml-1 rounded bg-muted px-1 py-px text-[10px] font-medium uppercase tracking-wide">small sample</span>}
    </span>
  )
}

export function BigScore({ value, n }: { value: number | string | null | undefined; n: number }) {
  const v = num(value)
  return (
    <div className="flex items-center gap-4">
      <div className="text-5xl font-semibold tracking-tight tabular-nums">{v === null ? '–' : v.toFixed(1)}</div>
      <div className="space-y-1">
        <Stars value={v} size={20} />
        <SampleSize n={n} className="block" />
      </div>
    </div>
  )
}
