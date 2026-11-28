import { cn } from '@/lib/utils'

export function TagChip({
  label,
  count,
  selected,
  onClick,
  disabled,
  className,
}: {
  label: string
  count?: number
  selected?: boolean
  onClick?: () => void
  disabled?: boolean
  className?: string
}) {
  const classes = cn(
    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
    selected ? 'border-primary bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
    onClick && !disabled && !selected && 'hover:border-primary/50 hover:bg-primary/5',
    disabled && 'cursor-not-allowed opacity-50',
    className,
  )
  const content = (
    <>
      {label}
      {count !== undefined && <span className={cn('tabular-nums', selected ? 'opacity-80' : 'text-muted-foreground')}>{count}</span>}
    </>
  )
  if (!onClick) return <span className={classes}>{content}</span>
  return (
    <button type="button" className={classes} onClick={onClick} disabled={disabled} aria-pressed={selected}>
      {content}
    </button>
  )
}
