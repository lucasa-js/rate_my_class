import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, EyeOff, Info, Loader2, Save, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useBlocker, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Stars } from '@/components/common/Ratings'
import { TagChip } from '@/components/common/TagChip'
import { Container } from '@/components/layout/Layout'
import { useAutocomplete, useCourseProfessors, useProfessorSearch, useTags } from '@/lib/api'
import { GRADES, MAX_TAGS, PROMPTS, QUARTERS, RATING_CATEGORIES, TRI_QUESTIONS } from '@/lib/constants'
import { coursePath } from '@/lib/format'
import { friendlyError, supabase } from '@/lib/supabase'
import type { PromptKey, Quarter, TriQuestion, TriState } from '@/lib/types'
import { useAuth } from '@/hooks/useAuth'
import { useDebounced } from '@/hooks/useDebounced'
import { cn } from '@/lib/utils'

const UNKNOWN = '__unknown'

interface Draft {
  courseId: string
  courseCode: string
  professorId: string // '' = not chosen, UNKNOWN = not sure
  professorName: string
  year: string
  quarter: Quarter | ''
  ratings: Record<string, number | null>
  tri: Partial<Record<TriQuestion, TriState>>
  hours: string
  grade: string
  tags: number[]
  body: string
  prompts: Partial<Record<PromptKey, string>>
  anonymous: boolean
}

const emptyDraft = (): Draft => ({
  courseId: '',
  courseCode: '',
  professorId: '',
  professorName: '',
  year: '',
  quarter: '',
  ratings: Object.fromEntries(RATING_CATEGORIES.map((c) => [c.column, null])),
  tri: {},
  hours: '',
  grade: '',
  tags: [],
  body: '',
  prompts: {},
  anonymous: false,
})

const STEPS = ['Course & term', 'Ratings', 'Details & tags', 'Your review', 'Preview']
const DRAFT_KEY = 'rmc-review-draft'
const MIN_BODY = 20

function CoursePicker({ value, onPick }: { value: string; onPick: (id: string, code: string) => void }) {
  const [q, setQ] = useState('')
  const debounced = useDebounced(q, 150)
  const { data } = useAutocomplete(debounced)
  return (
    <div className="space-y-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder='Search e.g. "ICS 33" or "algorithms"' aria-label="Search for a course" />
      {q && (
        <ul className="max-h-64 overflow-auto rounded-lg border p-1">
          {(data?.courses ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(c.id, c.code)
                  setQ('')
                }}
                className={cn('w-full rounded px-3 py-2 text-left text-sm hover:bg-muted', value === c.id && 'bg-primary/10')}
              >
                <span className="font-medium">{c.code}</span> <span className="text-muted-foreground">{c.title}</span>
              </button>
            </li>
          ))}
          {data && data.courses.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No matching course.</li>}
        </ul>
      )}
    </div>
  )
}

function ScaleInput({ value, onChange, label, low, high, description, neutral, id }: { value: number | null; onChange: (v: number) => void; label: string; low: string; high: string; description: string; neutral?: boolean; id: string }) {
  return (
    <fieldset className="rounded-xl border p-4">
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium" id={`${id}-label`}>
          {label}
        </p>
        {neutral && <span className="text-xs text-muted-foreground">Higher is not worse</span>}
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{description}</p>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-5 gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(n)}
            className={cn(
              'h-11 rounded-lg border text-sm font-semibold tabular-nums transition',
              value === n ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary/50 hover:bg-primary/5',
            )}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-muted-foreground">
        <span>1 · {low}</span>
        <span>5 · {high}</span>
      </div>
    </fieldset>
  )
}

function TriInput({ value, onChange, label }: { value?: TriState; onChange: (v: TriState) => void; label: string }) {
  const opts: { v: TriState; l: string }[] = [
    { v: 'yes', l: 'Yes' },
    { v: 'no', l: 'No' },
    { v: 'na', l: 'N/A or unsure' },
  ]
  return (
    <div className="flex flex-col gap-2 border-b py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex gap-1">
        {opts.map((o) => (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={value === o.v}
            onClick={() => onChange(o.v)}
            className={cn('h-8 rounded-md border px-3 text-sm transition', value === o.v ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
          >
            {o.l}
          </button>
        ))}
      </div>
    </div>
  )
}

function RequestProfessorDialog({ open, onOpenChange, courseId }: { open: boolean; onOpenChange: (o: boolean) => void; courseId: string }) {
  const { user } = useAuth()
  const [name, setName] = useState('')
  const [term, setTerm] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    if (!user) return
    setBusy(true)
    const { error } = await supabase.from('content_requests').insert({
      requester_id: user.id,
      kind: 'professor',
      course_id: courseId || null,
      professor_name: name.trim(),
      term_label: term.trim() || null,
      details: details.trim() || `Please add ${name.trim()} as an instructor${term ? ` (${term})` : ''}.`,
    })
    setBusy(false)
    if (error) return toast.error(friendlyError(error))
    toast.success('Request sent. You can still submit your review with “Not sure / not listed”.')
    onOpenChange(false)
    setName('')
    setTerm('')
    setDetails('')
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request a missing professor</DialogTitle>
          <DialogDescription>An administrator will check official sources before adding them.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rq-name">Professor’s name</Label>
            <Input id="rq-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rq-term">Term they taught it (optional)</Label>
            <Input id="rq-term" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="e.g. Fall 2025" maxLength={40} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rq-details">Anything else (optional)</Label>
            <Textarea id="rq-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={3} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || name.trim().length < 2}>
            Send request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function WriteReviewPage() {
  const { user } = useAuth()
  const [sp] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const editId = sp.get('edit')
  const { data: tags } = useTags()

  const [draft, setDraft] = useState<Draft>(() => {
    if (editId) return emptyDraft()
    try {
      const saved = localStorage.getItem(DRAFT_KEY)
      if (saved) return { ...emptyDraft(), ...JSON.parse(saved) }
    } catch {
      /* ignore corrupt drafts */
    }
    return emptyDraft()
  })
  const [step, setStep] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [requestOpen, setRequestOpen] = useState(sp.get('request') === 'professor')
  const [profQuery, setProfQuery] = useState('')
  const profSearch = useProfessorSearch(useDebounced(profQuery, 200))

  const update = useCallback((patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setDirty(true)
  }, [])

  // Prefill from ?course= / ?prof= links.
  const prefillCourse = sp.get('course')
  const prefill = useQuery({
    queryKey: ['prefill', prefillCourse],
    enabled: Boolean(prefillCourse) && !editId,
    queryFn: async () => (await supabase.from('courses').select('id, code').eq('id', prefillCourse!).maybeSingle()).data,
  })
  useEffect(() => {
    if (prefill.data && draft.courseId !== prefill.data.id) {
      setDraft((d) => ({ ...d, courseId: prefill.data!.id, courseCode: prefill.data!.code, professorId: sp.get('prof') ?? '', professorName: '' }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill.data])

  // Edit mode: load the user's own review (base table, visible to its author via RLS).
  const existing = useQuery({
    queryKey: ['edit-review', editId],
    enabled: Boolean(editId && user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reviews')
        .select('*, course:courses!inner(code), term:academic_terms!inner(year, quarter), professor:professors(name), review_tag_assignments(tag_id)')
        .eq('id', editId!)
        .eq('user_id', user!.id)
        .maybeSingle()
      if (error) throw error
      return data
    },
  })
  useEffect(() => {
    const r = existing.data
    if (!r) return
    setDraft({
      courseId: r.course_id,
      courseCode: r.course.code,
      professorId: r.professor_id ?? UNKNOWN,
      professorName: r.professor?.name ?? '',
      year: String(r.term.year),
      quarter: r.term.quarter,
      ratings: Object.fromEntries(RATING_CATEGORIES.map((c) => [c.column, r[c.column] ?? null])),
      tri: Object.fromEntries(TRI_QUESTIONS.map((q) => [q.key, r[q.key] ?? undefined]).filter(([, v]) => v)),
      hours: r.hours_per_week === null ? '' : String(r.hours_per_week),
      grade: r.grade_received ?? '',
      tags: (r.review_tag_assignments ?? []).map((t: { tag_id: number }) => t.tag_id),
      body: r.body ?? '',
      prompts: r.prompt_responses ?? {},
      anonymous: r.is_anonymous,
    })
  }, [existing.data])

  // Autosave drafts of new reviews.
  useEffect(() => {
    if (!editId && dirty) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  }, [draft, dirty, editId])

  // Protect against accidental loss: browser close/reload and in-app navigation.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty && !submitting) e.preventDefault()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty, submitting])
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !submitting && currentLocation.pathname !== nextLocation.pathname)

  const { data: courseProfs } = useCourseProfessors(draft.courseId || undefined)
  const hasProfessor = draft.professorId !== '' && draft.professorId !== UNKNOWN
  const currentYear = new Date().getFullYear()
  const years = useMemo(() => Array.from({ length: 12 }, (_, i) => String(currentYear - i)), [currentYear])

  function validate(s: number): string[] {
    const e: string[] = []
    if (s === 0) {
      if (!draft.courseId) e.push('Choose a course.')
      if (!draft.professorId) e.push('Choose a professor, or “Not sure / not listed”.')
      if (!draft.year || !draft.quarter) e.push('Choose the quarter and year you took the course.')
      if (draft.year && draft.quarter) {
        const startMonth = { winter: 0, spring: 2, summer: 5, fall: 8 }[draft.quarter]
        if (new Date(Number(draft.year), startMonth, 1) > new Date()) e.push('That term has not started yet.')
      }
    }
    if (s === 1) {
      for (const c of RATING_CATEGORIES) {
        if (c.key === 'teaching_quality') {
          if (hasProfessor && !draft.ratings[c.column]) e.push('Rate the teaching quality of the professor you selected.')
        } else if (c.required && !draft.ratings[c.column]) e.push(`Rate ${c.label.toLowerCase()}.`)
      }
    }
    if (s === 2) {
      if (!draft.tri.would_recommend) e.push('Say whether you would recommend the course.')
      if (draft.hours !== '') {
        const h = Number(draft.hours)
        if (!Number.isFinite(h) || h < 0 || h > 80) e.push('Weekly hours must be between 0 and 80.')
      }
      if (draft.tags.length > MAX_TAGS) e.push(`Choose at most ${MAX_TAGS} tags.`)
    }
    if (s === 3) {
      if (draft.body.trim().length < MIN_BODY) e.push(`Write at least ${MIN_BODY} characters about your experience.`)
      if (draft.body.length > 5000) e.push('Reviews are limited to 5,000 characters.')
      const contact = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}/i
      if (contact.test(draft.body) || Object.values(draft.prompts).some((p) => p && contact.test(p))) {
        e.push('Please remove email addresses or phone numbers.')
      }
    }
    return e
  }

  function next() {
    const e = validate(step)
    setErrors(e)
    if (e.length === 0) {
      setStep((s) => Math.min(STEPS.length - 1, s + 1))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  async function submit() {
    if (!user) return
    for (let s = 0; s < 4; s++) {
      const e = validate(s)
      if (e.length) {
        setStep(s)
        setErrors(e)
        return
      }
    }
    setSubmitting(true)
    try {
      const { data: termId, error: termErr } = await supabase.rpc('ensure_term', { p_year: Number(draft.year), p_quarter: draft.quarter })
      if (termErr) throw termErr
      const row = {
        course_id: draft.courseId,
        professor_id: hasProfessor ? draft.professorId : null,
        term_id: termId as string,
        ...Object.fromEntries(
          RATING_CATEGORIES.map((c) => [c.column, c.key === 'teaching_quality' && !hasProfessor ? null : draft.ratings[c.column]]),
        ),
        ...Object.fromEntries(TRI_QUESTIONS.map((q) => [q.key, q.requiresProfessor && !hasProfessor ? null : draft.tri[q.key] ?? null])),
        hours_per_week: draft.hours === '' ? null : Number(draft.hours),
        grade_received: draft.grade || null,
        body: draft.body.trim(),
        prompt_responses: Object.fromEntries(Object.entries(draft.prompts).filter(([, v]) => v && v.trim())),
        is_anonymous: draft.anonymous,
      }
      let reviewId = editId
      if (editId) {
        const { course_id: _ignored, ...editable } = row
        void _ignored
        const { error } = await supabase.from('reviews').update(editable).eq('id', editId)
        if (error) throw error
        const { error: delErr } = await supabase.from('review_tag_assignments').delete().eq('review_id', editId)
        if (delErr) throw delErr
      } else {
        const { data, error } = await supabase.from('reviews').insert({ ...row, user_id: user.id }).select('id').single()
        if (error) throw error
        reviewId = data.id
      }
      if (draft.tags.length) {
        const { error } = await supabase.from('review_tag_assignments').insert(draft.tags.map((tag_id) => ({ review_id: reviewId, tag_id })))
        if (error) throw error
      }
      localStorage.removeItem(DRAFT_KEY)
      setDirty(false)
      await qc.invalidateQueries()
      toast.success(editId ? 'Review updated' : 'Thanks! Your review is live.')
      navigate(`${coursePath(draft.courseCode)}?tab=reviews&sort=recent`)
    } catch (err) {
      toast.error(friendlyError(err))
      setErrors([friendlyError(err)])
    } finally {
      setSubmitting(false)
    }
  }

  const tagLabel = (id: number) => tags?.find((t) => t.id === id)?.label ?? ''

  return (
    <Container className="max-w-3xl">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{editId ? 'Edit your review' : 'Write a review'}</h1>
      <p className="mt-1 text-muted-foreground">
        Honest, specific reviews help other students most. Criticise the course and the teaching, never people personally.{' '}
        <Link to="/about#guidelines" className="text-primary hover:underline">
          Guidelines
        </Link>
      </p>

      <ol className="mt-6 grid grid-cols-5 gap-2" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              disabled={i > step}
              onClick={() => i < step && setStep(i)}
              className="w-full text-left disabled:cursor-default"
              aria-current={i === step ? 'step' : undefined}
            >
              <div className={cn('h-1.5 rounded-full', i <= step ? 'bg-primary' : 'bg-muted')} />
              <p className={cn('mt-1.5 hidden text-xs sm:block', i === step ? 'font-medium' : 'text-muted-foreground')}>
                {i + 1}. {s}
              </p>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-sm text-muted-foreground sm:hidden">
        Step {step + 1} of {STEPS.length}: {STEPS[step]}
      </p>

      {!editId && dirty && (
        <p className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
          <Save className="size-3" /> Draft saved on this device
        </p>
      )}

      {errors.length > 0 && (
        <Alert variant="destructive" className="mt-4" role="alert">
          <AlertDescription>
            <ul className="list-disc pl-4">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="mt-6 space-y-6">
        {step === 0 && (
          <>
            <section className="space-y-2">
              <Label className="text-base">Course</Label>
              {draft.courseId ? (
                <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-4 py-3">
                  <span className="font-medium">{draft.courseCode}</span>
                  {!editId && (
                    <Button variant="ghost" size="sm" onClick={() => update({ courseId: '', courseCode: '', professorId: '', professorName: '' })}>
                      Change
                    </Button>
                  )}
                </div>
              ) : (
                <CoursePicker value={draft.courseId} onPick={(id, code) => update({ courseId: id, courseCode: code, professorId: '', professorName: '' })} />
              )}
            </section>

            {draft.courseId && (
              <section className="space-y-2">
                <Label className="text-base">Professor</Label>
                <p className="text-sm text-muted-foreground">Professors known to have taught this course are listed first.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(courseProfs ?? []).slice(0, 12).map((p) => (
                    <button
                      key={p.professor_id}
                      type="button"
                      onClick={() => update({ professorId: p.professor_id, professorName: p.professor_name })}
                      className={cn('rounded-lg border px-3 py-2 text-left text-sm transition', draft.professorId === p.professor_id ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-muted')}
                    >
                      {p.professor_name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => update({ professorId: UNKNOWN, professorName: '' })}
                    className={cn('rounded-lg border border-dashed px-3 py-2 text-left text-sm transition', draft.professorId === UNKNOWN ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-muted')}
                  >
                    Not sure / not listed
                  </button>
                </div>
                <div className="space-y-2 pt-2">
                  <Input value={profQuery} onChange={(e) => setProfQuery(e.target.value)} placeholder="Search all professors" aria-label="Search all professors" />
                  {profQuery.length >= 2 && (
                    <ul className="max-h-48 overflow-auto rounded-lg border p-1">
                      {(profSearch.data ?? []).map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            className="w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted"
                            onClick={() => {
                              update({ professorId: p.id, professorName: p.name })
                              setProfQuery('')
                            }}
                          >
                            {p.name} {p.department_name && <span className="text-xs text-muted-foreground">{p.department_name}</span>}
                          </button>
                        </li>
                      ))}
                      {profSearch.data?.length === 0 && <li className="px-3 py-1.5 text-sm text-muted-foreground">No match.</li>}
                    </ul>
                  )}
                  {draft.professorName && !courseProfs?.some((p) => p.professor_id === draft.professorId) && (
                    <p className="text-sm">
                      Selected: <span className="font-medium">{draft.professorName}</span>
                    </p>
                  )}
                  <Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={() => setRequestOpen(true)}>
                    <UserPlus className="size-3.5" /> Professor missing? Request them
                  </Button>
                </div>
              </section>
            )}

            <section className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Quarter</Label>
                <Select value={draft.quarter} onValueChange={(v) => update({ quarter: v as Quarter })}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose quarter" />
                  </SelectTrigger>
                  <SelectContent>
                    {QUARTERS.map((q) => (
                      <SelectItem key={q.value} value={q.value}>
                        {q.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Year</Label>
                <Select value={draft.year} onValueChange={(v) => update({ year: v })}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose year" />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map((y) => (
                      <SelectItem key={y} value={y}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                You can review a course once per professor and term. If you retook it in another term, you can review that term separately.
              </p>
            </section>
          </>
        )}

        {step === 1 && (
          <>
            <Alert>
              <Info className="size-4" />
              <AlertDescription>
                Difficulty and workload describe how demanding the course was, not whether it was good. A hard, heavy course can still deserve 5 stars overall.
              </AlertDescription>
            </Alert>
            {RATING_CATEGORIES.filter((c) => c.key !== 'teaching_quality' || hasProfessor).map((c) => (
              <ScaleInput
                key={c.key}
                id={c.key}
                label={c.key === 'teaching_quality' ? `Teaching quality (${draft.professorName || 'selected professor'})` : c.label}
                description={c.description}
                low={c.low}
                high={c.high}
                neutral={c.neutral}
                value={draft.ratings[c.column]}
                onChange={(v) => update({ ratings: { ...draft.ratings, [c.column]: v } })}
              />
            ))}
          </>
        )}

        {step === 2 && (
          <>
            <section>
              {TRI_QUESTIONS.filter((q) => !q.requiresProfessor || hasProfessor).map((q) => (
                <TriInput key={q.key} label={q.label + (q.key === 'would_recommend' ? ' *' : '')} value={draft.tri[q.key]} onChange={(v) => update({ tri: { ...draft.tri, [q.key]: v } })} />
              ))}
            </section>
            <section className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="hours">Hours per week outside class (optional)</Label>
                <Input id="hours" type="number" min={0} max={80} step={0.5} inputMode="decimal" value={draft.hours} onChange={(e) => update({ hours: e.target.value })} placeholder="e.g. 8" />
              </div>
              <div className="space-y-1.5">
                <Label>Grade received (optional)</Label>
                <Select value={draft.grade || '__none'} onValueChange={(v) => update({ grade: v === '__none' ? '' : v })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Prefer not to say</SelectItem>
                    {GRADES.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Only shown in aggregate once enough students report one.</p>
              </div>
            </section>
            <section>
              <div className="mb-2 flex items-baseline justify-between">
                <Label className="text-base">Tags</Label>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {draft.tags.length}/{MAX_TAGS} selected
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(tags ?? []).map((t) => {
                  const on = draft.tags.includes(t.id)
                  return (
                    <TagChip
                      key={t.id}
                      label={t.label}
                      selected={on}
                      disabled={!on && draft.tags.length >= MAX_TAGS}
                      onClick={() => update({ tags: on ? draft.tags.filter((x) => x !== t.id) : [...draft.tags, t.id] })}
                    />
                  )
                })}
              </div>
            </section>
          </>
        )}

        {step === 3 && (
          <>
            <section className="space-y-1.5">
              <Label htmlFor="body" className="text-base">
                Your review *
              </Label>
              <Textarea
                id="body"
                rows={8}
                value={draft.body}
                onChange={(e) => update({ body: e.target.value })}
                maxLength={5000}
                placeholder="What was the course like? What helped you succeed? What would you tell a friend before they enroll?"
              />
              <p className="text-right text-xs text-muted-foreground tabular-nums">{draft.body.length}/5000</p>
            </section>
            <section className="space-y-4">
              <p className="text-sm font-medium">Optional prompts</p>
              {PROMPTS.map((p) => (
                <div key={p.key} className="space-y-1.5">
                  <Label htmlFor={p.key} className="font-normal text-muted-foreground">
                    {p.label}
                  </Label>
                  <Textarea id={p.key} rows={2} maxLength={1500} value={draft.prompts[p.key] ?? ''} onChange={(e) => update({ prompts: { ...draft.prompts, [p.key]: e.target.value } })} />
                </div>
              ))}
            </section>
            <Label className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 font-normal">
              <Checkbox checked={draft.anonymous} onCheckedChange={(c) => update({ anonymous: Boolean(c) })} className="mt-0.5" />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  <EyeOff className="size-4" /> Post anonymously
                </span>
                <span className="text-sm text-muted-foreground">
                  Your username and picture are hidden from everyone. RateMyCourse still links the review to your account privately so you can edit it and so duplicates and abuse can be prevented.
                </span>
              </span>
            </Label>
          </>
        )}

        {step === 4 && (
          <section className="space-y-4 rounded-xl border p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{draft.courseCode}</p>
                <p className="text-sm text-muted-foreground">
                  {draft.professorName || 'Professor not specified'} · {QUARTERS.find((q) => q.value === draft.quarter)?.label} {draft.year} ·{' '}
                  {draft.anonymous ? 'Anonymous' : 'Posted with your username'}
                </p>
              </div>
              <Stars value={draft.ratings.overall_rating} size={18} />
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
              {RATING_CATEGORIES.filter((c) => draft.ratings[c.column]).map((c) => (
                <div key={c.key} className="flex justify-between border-b border-dashed py-1">
                  <dt className="text-muted-foreground">{c.label}</dt>
                  <dd className="font-medium tabular-nums">{draft.ratings[c.column]}/5</dd>
                </div>
              ))}
            </dl>
            <p className="whitespace-pre-line">{draft.body}</p>
            {draft.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {draft.tags.map((t) => (
                  <TagChip key={t} label={tagLabel(t)} />
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              By submitting you confirm this reflects your own experience. You can edit or delete it later from your profile.
            </p>
          </section>
        )}
      </div>

      <div className="mt-8 flex items-center justify-between gap-2 border-t pt-4">
        <Button variant="outline" onClick={() => (step === 0 ? navigate(-1) : setStep(step - 1))}>
          <ChevronLeft className="size-4" /> {step === 0 ? 'Cancel' : 'Back'}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={next}>
            Continue <ChevronRight className="size-4" />
          </Button>
        ) : (
          <Button onClick={submit} disabled={submitting}>
            {submitting ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {editId ? 'Save changes' : 'Submit review'}
          </Button>
        )}
      </div>
      {!editId && dirty && (
        <div className="mt-3 text-right">
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-destructive"
            onClick={() => {
              if (confirm('Discard this draft?')) {
                localStorage.removeItem(DRAFT_KEY)
                setDraft(emptyDraft())
                setDirty(false)
                setStep(0)
              }
            }}
          >
            Discard draft
          </button>
        </div>
      )}

      <RequestProfessorDialog open={requestOpen} onOpenChange={setRequestOpen} courseId={draft.courseId} />

      <Dialog open={blocker.state === 'blocked'} onOpenChange={(o) => !o && blocker.reset?.()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave this page?</DialogTitle>
            <DialogDescription>
              {editId ? 'Your unsaved changes will be lost.' : 'Your draft is saved on this device, but it has not been submitted.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()}>
              Stay
            </Button>
            <Button onClick={() => blocker.proceed?.()}>Leave</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Container>
  )
}
