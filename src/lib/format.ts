import type { Course, CourseCard } from './types'

export function fmtRating(v: number | string | null | undefined, digits = 1): string {
  if (v === null || v === undefined || v === '') return '–'
  return Number(v).toFixed(digits)
}

export function num(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function fmtUnits(c: Pick<CourseCard | Course, 'units_min' | 'units_max'>): string {
  const lo = num(c.units_min)
  const hi = num(c.units_max)
  if (lo === null) return 'Units vary'
  const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
  if (hi === null || hi === lo) return `${f(lo)} unit${lo === 1 ? '' : 's'}`
  return `${f(lo)}–${f(hi)} units`
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function plural(n: number, word: string, pluralWord = `${word}s`) {
  return `${n.toLocaleString()} ${n === 1 ? word : pluralWord}`
}

export function academicYearLabel(start: number) {
  return `${start}–${String((start + 1) % 100).padStart(2, '0')}`
}

/** Course URL slug, e.g. "COMPSCI 161" -> "compsci-161", "I&C SCI 46" -> "ic-sci-46". */
export function courseSlug(code: string) {
  return code.toLowerCase().replace(/&/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export function coursePath(code: string) {
  return `/courses/${courseSlug(code)}`
}
