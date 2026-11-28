import { Link } from 'react-router'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SampleSize, scaleColor } from '@/components/common/Ratings'
import { fmtRating, num } from '@/lib/format'
import type { ProfessorSummary } from '@/lib/types'

const pct = (v: number | null) => (num(v) === null ? '–' : `${Math.round(Number(v))}%`)

export function ProfessorTable({ rows, onSelect, selected }: { rows: ProfessorSummary[]; onSelect?: (id: string) => void; selected?: string | null }) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Professor</TableHead>
            <TableHead className="text-right">Overall</TableHead>
            <TableHead className="text-right">Difficulty</TableHead>
            <TableHead className="text-right">Workload</TableHead>
            <TableHead className="text-right">Teaching</TableHead>
            <TableHead className="text-right">Grading</TableHead>
            <TableHead className="text-right">Hours/wk</TableHead>
            <TableHead className="text-right">Recommend</TableHead>
            <TableHead className="text-right">Take again</TableHead>
            <TableHead className="text-right">Reviews</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.professor_id} data-state={selected === r.professor_id ? 'selected' : undefined}>
              <TableCell className="font-medium">
                <div className="flex flex-col">
                  <Link to={`/professors/${r.professor_id}`} className="hover:underline">
                    {r.professor_name}
                  </Link>
                  {onSelect && (
                    <button className="w-fit text-xs text-primary hover:underline" onClick={() => onSelect(r.professor_id)}>
                      {selected === r.professor_id ? 'Showing only this professor' : 'Filter course page'}
                    </button>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{fmtRating(r.avg_overall)}</TableCell>
              <TableCell className="text-right tabular-nums">
                <span className="mr-1 inline-block size-2 rounded-full" style={{ background: scaleColor(num(r.avg_difficulty)) }} />
                {fmtRating(r.avg_difficulty)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <span className="mr-1 inline-block size-2 rounded-full" style={{ background: scaleColor(num(r.avg_workload)) }} />
                {fmtRating(r.avg_workload)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmtRating(r.avg_teaching_quality)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtRating(r.avg_grading_fairness)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtRating(r.avg_hours_per_week)}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(r.recommend_pct)}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(r.take_again_pct)}</TableCell>
              <TableCell className="text-right">
                <SampleSize n={r.review_count} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
