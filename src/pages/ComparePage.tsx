import { useQueries } from '@tanstack/react-query'
import { Plus, Scale, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Stars, scaleColor } from '@/components/common/Ratings'
import { EmptyState, PageHeader } from '@/components/common/States'
import { TagChip } from '@/components/common/TagChip'
import { Container } from '@/components/layout/Layout'
import { useAutocomplete, useCoursesByIds } from '@/lib/api'
import { MAX_COMPARE, SMALL_SAMPLE } from '@/lib/constants'
import { coursePath, fmtRating, fmtUnits, num } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { CourseStats } from '@/lib/types'
import { useDebounced } from '@/hooks/useDebounced'

function AddCourse({ onAdd, exclude }: { onAdd: (id: string) => void; exclude: string[] }) {
  const [q, setQ] = useState('')
  const { data } = useAutocomplete(useDebounced(q, 150))
  const matches = (data?.courses ?? []).filter((c) => !exclude.includes(c.id))
  function add(id: string) {
    onAdd(id)
    setQ('')
  }
  return (
    <div className="relative w-full max-w-sm">
      <Plus className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // Enter adds the best match, so the picker works without a mouse.
          if (e.key === 'Enter' && matches[0]) {
            e.preventDefault()
            add(matches[0].id)
          }
        }}
        placeholder="Add a course, e.g. CS 171" className="pl-9" aria-label="Add a course to compare" />
      {q && matches.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-lg">
          {matches.map((c, i) => (
              <li key={c.id}>
                <button
                  className={`w-full rounded px-3 py-2 text-left text-sm hover:bg-muted ${i === 0 ? 'bg-muted/60' : ''}`}
                  onClick={() => add(c.id)}
                >
                  <span className="font-medium">{c.code}</span> <span className="text-muted-foreground">{c.title}</span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}

export default function ComparePage() {
  const [sp, setSp] = useSearchParams()
  const ids = (sp.get('ids') ?? '').split(',').filter(Boolean).slice(0, MAX_COMPARE)
  const { data: cards } = useCoursesByIds(ids)
  const stats = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['course-stats', id, {}],
      queryFn: async () => {
        const { data, error } = await supabase.rpc('course_stats', { p_course_id: id })
        if (error) throw error
        return data as CourseStats
      },
    })),
  })
  const setIds = (next: string[]) => setSp(next.length ? { ids: next.join(',') } : {})
  const ordered = ids.map((id, i) => ({ card: cards?.find((c) => c.id === id), stats: stats[i]?.data })).filter((x) => x.card)

  type Row = { label: string; render: (x: (typeof ordered)[number]) => React.ReactNode; best?: (x: (typeof ordered)[number]) => number | null; higherIsBetter?: boolean }
  const rows: Row[] = [
    {
      label: 'Overall rating',
      render: ({ card }) => (
        <span className="flex items-center gap-2">
          <span className="font-semibold tabular-nums">{fmtRating(card!.avg_overall)}</span>
          <Stars value={card!.avg_overall} size={13} />
        </span>
      ),
      best: ({ card }) => num(card!.avg_overall),
      higherIsBetter: true,
    },
    {
      label: 'Difficulty',
      render: ({ card }) => (
        <span className="flex items-center gap-1.5 tabular-nums">
          <span className="size-2 rounded-full" style={{ background: scaleColor(num(card!.avg_difficulty)) }} />
          {fmtRating(card!.avg_difficulty)}
        </span>
      ),
    },
    {
      label: 'Workload',
      render: ({ card }) => (
        <span className="flex items-center gap-1.5 tabular-nums">
          <span className="size-2 rounded-full" style={{ background: scaleColor(num(card!.avg_workload)) }} />
          {fmtRating(card!.avg_workload)}
        </span>
      ),
    },
    { label: 'Avg. weekly hours', render: ({ card }) => (num(card!.avg_hours_per_week) === null ? '–' : `${num(card!.avg_hours_per_week)!.toFixed(1)} h`) },
    { label: 'Would recommend', render: ({ card }) => (num(card!.recommend_pct) === null ? '–' : `${Math.round(num(card!.recommend_pct)!)}%`), best: ({ card }) => num(card!.recommend_pct), higherIsBetter: true },
    { label: 'Practical usefulness', render: ({ stats }) => fmtRating(stats?.averages.usefulness), best: ({ stats }) => num(stats?.averages.usefulness), higherIsBetter: true },
    { label: 'Grading fairness', render: ({ stats }) => fmtRating(stats?.averages.grading_fairness), best: ({ stats }) => num(stats?.averages.grading_fairness), higherIsBetter: true },
    { label: 'Units', render: ({ card }) => fmtUnits(card!) },
    {
      label: 'Reviews',
      render: ({ card }) => (
        <span className="tabular-nums">
          {card!.review_count}
          {card!.review_count > 0 && card!.review_count < SMALL_SAMPLE && <span className="ml-1 text-xs text-muted-foreground">(small sample)</span>}
        </span>
      ),
    },
    {
      label: 'Popular tags',
      render: ({ card }) =>
        card!.top_tags.length ? (
          <div className="flex flex-wrap gap-1">
            {card!.top_tags.map((t) => (
              <TagChip key={t} label={t} className="text-[11px]" />
            ))}
          </div>
        ) : (
          '–'
        ),
    },
  ]

  const totalHours = ordered.reduce((s, x) => s + (num(x.card!.avg_hours_per_week) ?? 0), 0)
  const missingHours = ordered.filter((x) => num(x.card!.avg_hours_per_week) === null).length

  return (
    <Container>
      <PageHeader title="Compare courses" description={`Put up to ${MAX_COMPARE} courses side by side to choose electives or check whether a quarter is manageable.`}>
        {ids.length < MAX_COMPARE && <AddCourse onAdd={(id) => setIds([...ids, id])} exclude={ids} />}
      </PageHeader>

      {ids.length === 0 ? (
        <EmptyState icon={Scale} title="No courses selected">
          Add courses with the search box above, or use “Compare” on any course page.
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b bg-surface">
                  <th className="w-44 p-3 text-left font-medium text-muted-foreground">Course</th>
                  {ordered.map(({ card }) => (
                    <th key={card!.id} className="p-3 text-left align-top">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <Link to={coursePath(card!.code)} className="font-semibold text-primary hover:underline">
                            {card!.code}
                          </Link>
                          <p className="font-normal text-muted-foreground">{card!.title}</p>
                        </div>
                        <button onClick={() => setIds(ids.filter((i) => i !== card!.id))} aria-label={`Remove ${card!.code}`} className="text-muted-foreground hover:text-foreground">
                          <X className="size-4" />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const values = row.best ? ordered.map((x) => row.best!(x)) : []
                  const valid = values.filter((v): v is number => v !== null)
                  const top = valid.length > 1 ? (row.higherIsBetter ? Math.max(...valid) : Math.min(...valid)) : null
                  return (
                    <tr key={row.label} className="border-b last:border-0">
                      <th className="p-3 text-left font-medium text-muted-foreground">{row.label}</th>
                      {ordered.map((x, i) => (
                        <td key={x.card!.id} className={`p-3 ${top !== null && values[i] === top ? 'bg-primary/5 font-medium' : ''}`}>
                          {row.render(x)}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {ordered.length > 1 && (
            <div className="mt-6 rounded-xl border bg-card p-4 text-sm">
              <p className="font-medium">Taking these together?</p>
              <p className="text-muted-foreground">
                Reviewers report about <span className="font-semibold text-foreground">{totalHours.toFixed(1)} hours per week</span> outside class combined
                {missingHours > 0 && ` (${missingHours} course${missingHours === 1 ? ' has' : 's have'} no hours data yet)`}. Averages vary a lot by professor; check each course’s professor tab.
              </p>
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Highlighted cells mark the highest value in rows where higher is better. Difficulty and workload are not ranked.</p>
          <Button variant="ghost" className="mt-2" onClick={() => setIds([])}>
            Clear comparison
          </Button>
        </>
      )}
    </Container>
  )
}
