import { BookOpen, Search, User } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAutocomplete } from '@/lib/api'
import { coursePath } from '@/lib/format'
import { useDebounced } from '@/hooks/useDebounced'
import { cn } from '@/lib/utils'

/** Course search with keyboard-navigable autocomplete (courses + professors). */
export function SearchBox({ size = 'md', autoFocus, className, initial = '' }: { size?: 'md' | 'lg'; autoFocus?: boolean; className?: string; initial?: string }) {
  const [q, setQ] = useState(initial)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const debounced = useDebounced(q, 150)
  const { data } = useAutocomplete(debounced)
  const navigate = useNavigate()
  const listId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => setQ(initial), [initial])

  const items = [
    ...(data?.courses ?? []).map((c) => ({ kind: 'course' as const, id: c.id, label: c.code, sub: c.title, href: coursePath(c.code), count: c.review_count })),
    ...(data?.professors ?? []).map((p) => ({ kind: 'professor' as const, id: p.id, label: p.name, sub: `${p.course_count} course${p.course_count === 1 ? '' : 's'} taught`, href: `/professors/${p.id}`, count: undefined })),
  ]
  const showList = open && q.trim().length > 0 && items.length > 0

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  function submit() {
    setOpen(false)
    if (active >= 0 && items[active]) {
      navigate(items[active].href)
      return
    }
    navigate(q.trim() ? `/courses?q=${encodeURIComponent(q.trim())}` : '/courses')
  }

  return (
    <div ref={wrapRef} className={cn('relative w-full', className)}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label htmlFor={`${listId}-input`} className="sr-only">
          Search courses or professors
        </label>
        <Search className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground', size === 'lg' ? 'left-4 size-5' : 'left-3 size-4')} />
        <input
          id={`${listId}-input`}
          autoFocus={autoFocus}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((a) => Math.min(items.length - 1, a + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => Math.max(-1, a - 1))
            } else if (e.key === 'Escape') setOpen(false)
          }}
          placeholder='Try "CS 161", "ICS 46", "algorithms" or a professor'
          className={cn(
            'w-full rounded-xl border bg-card shadow-sm outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/15',
            size === 'lg' ? 'h-14 pl-12 pr-28 text-base' : 'h-10 pl-9 pr-3 text-sm',
          )}
        />
        {size === 'lg' && (
          <button type="submit" className="absolute right-2 top-1/2 h-10 -translate-y-1/2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Search
          </button>
        )}
      </form>
      {showList && (
        <ul id={listId} role="listbox" className="absolute z-50 mt-2 max-h-96 w-full overflow-auto rounded-xl border bg-popover p-1 text-left shadow-lg">
          {items.map((it, i) => (
            <li
              key={`${it.kind}-${it.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                setOpen(false)
                navigate(it.href)
              }}
              onMouseEnter={() => setActive(i)}
              className={cn('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm', i === active && 'bg-muted')}
            >
              {it.kind === 'course' ? <BookOpen className="size-4 shrink-0 text-primary" /> : <User className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1">
                <span className="font-medium">{it.label}</span>
                <span className="ml-2 truncate text-muted-foreground">{it.sub}</span>
              </span>
              {it.count !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{it.count ? `${it.count} reviews` : 'Not yet rated'}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
