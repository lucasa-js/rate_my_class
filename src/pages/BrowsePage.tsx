import { ChevronLeft, ChevronRight, Filter, SearchX, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { CourseCard } from '@/components/course/CourseCard'
import { SearchBox } from '@/components/common/SearchBox'
import { EmptyState, ErrorState } from '@/components/common/States'
import { TagChip } from '@/components/common/TagChip'
import { Container } from '@/components/layout/Layout'
import { PAGE_SIZE, useCourseSearch, useDepartments, useProfessor, useProfessorSearch, useTags, type BrowseFilters } from '@/lib/api'
import { BROWSE_SORTS, LEVEL_LABELS } from '@/lib/constants'
import { useDebounced } from '@/hooks/useDebounced'

const ANY = '__any'

function listParam(sp: URLSearchParams, key: string) {
  return sp.getAll(key).filter(Boolean)
}
function numParam(sp: URLSearchParams, key: string) {
  const v = sp.get(key)
  return v === null || v === '' ? undefined : Number(v)
}

function ProfessorFilter({ value, onChange }: { value?: string; onChange: (id?: string) => void }) {
  const [q, setQ] = useState('')
  const debounced = useDebounced(q, 200)
  const { data: results } = useProfessorSearch(debounced)
  const { data: selected } = useProfessor(value)
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg border bg-muted/50 px-3 py-2 text-sm">
        <span className="truncate">{selected?.prof?.name ?? 'Loading…'}</span>
        <button onClick={() => onChange(undefined)} aria-label="Clear professor filter">
          <X className="size-4" />
        </button>
      </div>
    )
  }
  return (
    <div className="relative">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search a professor"
        className="h-9 w-full rounded-md border bg-card px-3 text-sm outline-none focus:border-primary"
        aria-label="Filter by professor"
      />
      {q.length >= 2 && results && results.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 shadow-md">
          {results.map((p) => (
            <li key={p.id}>
              <button
                className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() => {
                  onChange(p.id)
                  setQ('')
                }}
              >
                {p.name}
                {p.department_name && <span className="ml-1 text-xs text-muted-foreground">{p.department_name}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RangeSelect({ label, value, onChange, options }: { label: string; value?: number; onChange: (v?: number) => void; options: { v: number; label: string }[] }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={value === undefined ? ANY : String(value)} onValueChange={(v) => onChange(v === ANY ? undefined : Number(v))}>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.v} value={String(o.v)}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export default function BrowsePage() {
  const [sp, setSp] = useSearchParams()
  const { data: depts } = useDepartments()
  const { data: tags } = useTags()

  const filters: BrowseFilters = useMemo(
    () => ({
      q: sp.get('q') ?? undefined,
      departments: listParam(sp, 'dept'),
      levels: listParam(sp, 'level'),
      professorId: sp.get('prof') ?? undefined,
      minOverall: numParam(sp, 'minOverall'),
      maxDifficulty: numParam(sp, 'maxDifficulty'),
      minDifficulty: numParam(sp, 'minDifficulty'),
      maxWorkload: numParam(sp, 'maxWorkload'),
      units: numParam(sp, 'units'),
      minReviews: numParam(sp, 'minReviews'),
      tags: listParam(sp, 'tag'),
      onlyRated: sp.get('rated') === '1',
      // Ignore unknown sort values from hand-edited or old links.
      sort: BROWSE_SORTS.some((o) => o.value === sp.get('sort')) ? sp.get('sort')! : undefined,
      page: numParam(sp, 'page') ?? 1,
    }),
    [sp],
  )
  const { data, isLoading, isFetching, error } = useCourseSearch(filters)

  /** Update URL params; any filter change resets pagination. */
  function update(mut: (p: URLSearchParams) => void, keepPage = false) {
    const next = new URLSearchParams(sp)
    mut(next)
    if (!keepPage) next.delete('page')
    setSp(next)
  }
  const setOne = (key: string, v?: string | number) => update((p) => (v === undefined || v === '' ? p.delete(key) : p.set(key, String(v))))
  const toggleMulti = (key: string, v: string) =>
    update((p) => {
      const cur = p.getAll(key)
      p.delete(key)
      for (const x of cur.includes(v) ? cur.filter((c) => c !== v) : [...cur, v]) p.append(key, x)
    })

  const activeCount =
    (filters.departments?.length ?? 0) + (filters.levels?.length ?? 0) + (filters.tags?.length ?? 0) +
    [filters.professorId, filters.minOverall, filters.maxDifficulty, filters.minDifficulty, filters.maxWorkload, filters.units, filters.minReviews].filter((x) => x !== undefined).length +
    (filters.onlyRated ? 1 : 0)
  const total = Number(data?.total ?? 0)
  const page = filters.page ?? 1
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const filterPanel = (
    <div className="space-y-6">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Department</legend>
        {(depts ?? []).map((d) => (
          <Label key={d.id} className="flex items-start gap-2 font-normal leading-snug">
            <Checkbox className="mt-0.5" checked={filters.departments?.includes(d.id)} onCheckedChange={() => toggleMulti('dept', d.id)} />
            <span>
              <span className="whitespace-nowrap">{d.code}</span> <span className="text-muted-foreground">· {d.name}</span>
            </span>
          </Label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Level</legend>
        {Object.entries(LEVEL_LABELS).map(([k, label]) => (
          <Label key={k} className="flex items-center gap-2 font-normal">
            <Checkbox checked={filters.levels?.includes(k)} onCheckedChange={() => toggleMulti('level', k)} />
            {label}
          </Label>
        ))}
      </fieldset>
      <div className="space-y-2">
        <p className="text-sm font-semibold">Professor</p>
        <ProfessorFilter value={filters.professorId} onChange={(id) => setOne('prof', id)} />
      </div>
      <div className="space-y-3">
        <p className="text-sm font-semibold">Ratings</p>
        <RangeSelect label="Minimum overall rating" value={filters.minOverall} onChange={(v) => setOne('minOverall', v)} options={[4.5, 4, 3.5, 3].map((v) => ({ v, label: `${v}+` }))} />
        <RangeSelect label="Maximum difficulty" value={filters.maxDifficulty} onChange={(v) => setOne('maxDifficulty', v)} options={[2, 2.5, 3, 3.5, 4].map((v) => ({ v, label: `≤ ${v}` }))} />
        <RangeSelect label="Minimum difficulty" value={filters.minDifficulty} onChange={(v) => setOne('minDifficulty', v)} options={[2, 3, 3.5, 4, 4.5].map((v) => ({ v, label: `≥ ${v}` }))} />
        <RangeSelect label="Maximum workload" value={filters.maxWorkload} onChange={(v) => setOne('maxWorkload', v)} options={[2, 2.5, 3, 3.5, 4].map((v) => ({ v, label: `≤ ${v}` }))} />
        <RangeSelect label="Units" value={filters.units} onChange={(v) => setOne('units', v)} options={[1, 2, 4, 8].map((v) => ({ v, label: `${v} units` }))} />
        <RangeSelect label="Minimum reviews" value={filters.minReviews} onChange={(v) => setOne('minReviews', v)} options={[1, 3, 5, 10, 25].map((v) => ({ v, label: `${v}+ reviews` }))} />
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox checked={filters.onlyRated} onCheckedChange={(c) => setOne('rated', c ? '1' : undefined)} />
          Only show rated courses
        </Label>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold">Review tags</p>
        <div className="flex flex-wrap gap-1.5">
          {(tags ?? []).map((t) => (
            <TagChip key={t.slug} label={t.label} selected={filters.tags?.includes(t.slug)} onClick={() => toggleMulti('tag', t.slug)} />
          ))}
        </div>
      </div>
      {activeCount > 0 && (
        <Button variant="outline" className="w-full" onClick={() => setSp(filters.q ? { q: filters.q } : {})}>
          Clear all filters
        </Button>
      )}
    </div>
  )

  return (
    <Container>
      <div className="mb-6 space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Browse courses</h1>
        <SearchBox initial={filters.q ?? ''} className="max-w-2xl" />
      </div>
      <div className="grid gap-8 lg:grid-cols-[17rem_1fr]">
        <aside className="hidden lg:block" aria-label="Filters">
          {filterPanel}
        </aside>
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {isLoading ? 'Searching…' : `${total.toLocaleString()} course${total === 1 ? '' : 's'}`}
              {filters.q && (
                <>
                  {' '}for <span className="font-medium text-foreground">“{filters.q}”</span>
                  <button className="ml-2 text-primary hover:underline" onClick={() => setOne('q')}>
                    clear
                  </button>
                </>
              )}
            </p>
            <div className="flex items-center gap-2">
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="outline" size="sm" className="lg:hidden">
                    <Filter className="size-4" /> Filters{activeCount > 0 && ` (${activeCount})`}
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-80 overflow-y-auto">
                  <SheetHeader>
                    <SheetTitle>Filters</SheetTitle>
                  </SheetHeader>
                  <div className="px-4 pb-8">{filterPanel}</div>
                </SheetContent>
              </Sheet>
              <Select value={filters.sort ?? (filters.q ? 'relevance' : 'course_number')} onValueChange={(v) => setOne('sort', v)}>
                <SelectTrigger className="w-48" aria-label="Sort courses">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BROWSE_SORTS.filter((s) => s.value !== 'relevance' || filters.q).map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {error ? (
            <ErrorState error={error} />
          ) : isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 9 }).map((_, i) => (
                <Skeleton key={i} className="h-48" />
              ))}
            </div>
          ) : data?.rows.length ? (
            <div className={`grid gap-4 transition-opacity sm:grid-cols-2 xl:grid-cols-3 ${isFetching ? 'opacity-60' : ''}`}>
              {data.rows.map((c) => (
                <CourseCard key={c.id} course={c} />
              ))}
            </div>
          ) : (
            <EmptyState icon={SearchX} title="No courses match">
              Try a different code like “ICS 46”, fewer filters, or check the spelling. Rating filters only match courses that have reviews.
            </EmptyState>
          )}

          {pages > 1 && (
            <nav className="mt-8 flex items-center justify-center gap-2" aria-label="Pagination">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => update((p) => p.set('page', String(page - 1)), true)}>
                <ChevronLeft className="size-4" /> Previous
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                Page {page} of {pages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => update((p) => p.set('page', String(page + 1)), true)}>
                Next <ChevronRight className="size-4" />
              </Button>
            </nav>
          )}
        </div>
      </div>
    </Container>
  )
}
