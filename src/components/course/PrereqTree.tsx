import { Link } from 'react-router'
import { coursePath } from '@/lib/format'
import type { PrereqNode } from '@/lib/types'

/** Render a prerequisite tree, preserving AND / OR grouping. Course codes link
 *  to their pages when the course exists in the database. */
export function PrereqTree({ node, known }: { node: PrereqNode | null | undefined; known: Set<string> }) {
  if (!node) return null
  const norm = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (node.course) {
    const linked = known.has(norm(node.course))
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {linked ? (
          <Link to={coursePath(node.course)} className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary hover:underline">
            {node.course}
          </Link>
        ) : (
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{node.course}</span>
        )}
        {node.min_grade && <span className="text-xs text-muted-foreground">min. {node.min_grade}</span>}
        {node.note && <span className="text-xs text-muted-foreground">({node.note})</span>}
      </span>
    )
  }
  if (node.text) return <span className="text-muted-foreground">{node.text}</span>
  const op = node.and ? 'and' : 'or'
  const children = node.and ?? node.or ?? []
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed p-1.5 ${op === 'or' ? 'border-gold/70' : ''}`}>
      {children.map((c, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          {i > 0 && <span className={`text-[11px] font-semibold uppercase ${op === 'or' ? 'text-amber-700 dark:text-gold' : 'text-muted-foreground'}`}>{op}</span>}
          <PrereqTree node={c} known={known} />
        </span>
      ))}
      {node.min_grade && <span className="text-xs text-muted-foreground">(min. {node.min_grade})</span>}
    </span>
  )
}
