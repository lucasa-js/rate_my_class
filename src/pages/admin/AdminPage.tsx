import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, EyeOff, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState, ErrorState, PageHeader } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { useDepartments, useProfessorSearch, useTerms } from '@/lib/api'
import { REPORT_REASONS } from '@/lib/constants'
import { coursePath, fmtDate } from '@/lib/format'
import { friendlyError, supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { useDebounced } from '@/hooks/useDebounced'

function useAdminQuery<T>(key: unknown[], fn: () => PromiseLike<{ data: unknown; error: unknown }>) {
  return useQuery({
    queryKey: ['admin', ...key],
    queryFn: async () => {
      const { data, error } = await fn()
      if (error) throw error
      return (data ?? []) as T
    },
  })
}

function useAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (fn: () => PromiseLike<{ error: unknown }>) => {
      const { error } = await fn()
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Done')
      qc.invalidateQueries()
    },
    onError: (e) => toast.error(friendlyError(e)),
  })
}

const reasonLabel = (r: string) => REPORT_REASONS.find((x) => x.value === r)?.label ?? r

// ------------------------------------------------------------------ reports
function ReportsTab() {
  const [status, setStatus] = useState('open')
  const q = useAdminQuery<
    {
      id: string
      reason: string
      details: string | null
      status: string
      created_at: string
      review: { id: string; body: string; status: string; overall_rating: number; course: { code: string } } | null
    }[]
  >(['reports', status], () =>
    supabase
      .from('reports')
      .select('id, reason, details, status, created_at, review:reviews(id, body, status, overall_rating, course:courses(code))')
      .eq('status', status)
      .order('created_at', { ascending: false })
      .limit(100),
  )
  const act = useAction()
  return (
    <div className="space-y-4">
      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="open">Open</SelectItem>
          <SelectItem value="resolved">Resolved</SelectItem>
          <SelectItem value="dismissed">Dismissed</SelectItem>
        </SelectContent>
      </Select>
      {q.error && <ErrorState error={q.error} />}
      {q.data?.length === 0 && <EmptyState title="No reports here" />}
      <ul className="space-y-3">
        {q.data?.map((r) => (
          <li key={r.id} className="rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="destructive">{reasonLabel(r.reason)}</Badge>
              {r.review && (
                <Link to={coursePath(r.review.course.code)} className="font-medium text-primary hover:underline">
                  {r.review.course.code}
                </Link>
              )}
              <span className="text-muted-foreground">Reported {fmtDate(r.created_at)}</span>
              {r.review && r.review.status !== 'published' && <Badge variant="outline">Review {r.review.status}</Badge>}
            </div>
            {r.details && <p className="mt-1 text-sm text-muted-foreground">Reporter: “{r.details}”</p>}
            <blockquote className="mt-2 whitespace-pre-line rounded-lg bg-surface p-3 text-sm">{r.review?.body || '(no text)'}</blockquote>
            {status === 'open' && r.review && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="destructive" onClick={() => act.mutate(() => supabase.rpc('moderate_review', { p_review_id: r.review!.id, p_action: 'hide_review', p_note: `Report: ${r.reason}` }))}>
                  <EyeOff className="size-4" /> Hide review
                </Button>
                <Button size="sm" variant="outline" onClick={() => act.mutate(() => supabase.rpc('resolve_report', { p_report_id: r.id, p_dismiss: true }))}>
                  <X className="size-4" /> Dismiss report
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ------------------------------------------------------------------ reviews
function ReviewsTab() {
  const [status, setStatus] = useState('published')
  const [search, setSearch] = useState('')
  const debounced = useDebounced(search, 300)
  const q = useAdminQuery<
    { id: string; body: string; status: string; is_anonymous: boolean; overall_rating: number; created_at: string; course: { code: string }; author: { username: string } }[]
  >(['reviews', status, debounced], () => {
    let query = supabase
      .from('reviews')
      .select('id, body, status, is_anonymous, overall_rating, created_at, course:courses!inner(code), author:profiles!inner(username)')
      .eq('status', status)
      .order('created_at', { ascending: false })
      .limit(100)
    if (debounced) query = query.ilike('body', `%${debounced}%`)
    return query
  })
  const act = useAction()
  const moderate = (id: string, action: string) => act.mutate(() => supabase.rpc('moderate_review', { p_review_id: id, p_action: action }))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="published">Published</SelectItem>
            <SelectItem value="hidden">Hidden</SelectItem>
            <SelectItem value="removed">Removed</SelectItem>
          </SelectContent>
        </Select>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search review text" className="max-w-xs" />
      </div>
      {q.error && <ErrorState error={q.error} />}
      {q.data?.length === 0 && <EmptyState title="No reviews" />}
      <ul className="space-y-3">
        {q.data?.map((r) => (
          <li key={r.id} className="rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{r.course.code}</span>
              <span className="text-muted-foreground">
                {r.overall_rating}/5 · @{r.author.username}
                {r.is_anonymous && ' (posted anonymously)'} · {fmtDate(r.created_at)}
              </span>
            </div>
            <p className="mt-2 line-clamp-4 whitespace-pre-line text-sm">{r.body}</p>
            <div className="mt-3 flex gap-2">
              {r.status === 'published' ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => moderate(r.id, 'hide_review')}>
                    <EyeOff className="size-4" /> Hide
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => confirm('Remove this review?') && moderate(r.id, 'remove_review')}>
                    <Trash2 className="size-4" /> Remove
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="outline" onClick={() => moderate(r.id, 'restore_review')}>
                  <RotateCcw className="size-4" /> Restore
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Staff can see the author of anonymous reviews for moderation only. Never share it.</p>
    </div>
  )
}

// ------------------------------------------------------------------ requests
function RequestsTab() {
  const q = useAdminQuery<
    { id: string; kind: string; professor_name: string | null; term_label: string | null; details: string; status: string; created_at: string; course: { code: string } | null }[]
  >(['requests'], () =>
    supabase.from('content_requests').select('id, kind, professor_name, term_label, details, status, created_at, course:courses(code)').order('created_at', { ascending: false }).limit(100),
  )
  const act = useAction()
  const [notes, setNotes] = useState<Record<string, string>>({})
  return (
    <div className="space-y-3">
      {q.data?.length === 0 && <EmptyState title="No requests" />}
      {q.data?.map((r) => (
        <div key={r.id} className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary" className="capitalize">
              {r.kind}
            </Badge>
            {r.course && <span className="font-medium">{r.course.code}</span>}
            {r.professor_name && <span>{r.professor_name}</span>}
            {r.term_label && <span className="text-muted-foreground">{r.term_label}</span>}
            <Badge variant={r.status === 'pending' ? 'default' : 'outline'} className="capitalize">
              {r.status}
            </Badge>
            <span className="text-muted-foreground">{fmtDate(r.created_at)}</span>
          </div>
          <p className="mt-2 text-sm">{r.details}</p>
          {r.status === 'pending' && (
            <div className="mt-3 space-y-2">
              <Input value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} placeholder="Note (optional)" />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => act.mutate(() => supabase.rpc('review_content_request', { p_request_id: r.id, p_approve: true, p_note: notes[r.id] || null }))}>
                  <Check className="size-4" /> Mark approved
                </Button>
                <Button size="sm" variant="outline" onClick={() => act.mutate(() => supabase.rpc('review_content_request', { p_request_id: r.id, p_approve: false, p_note: notes[r.id] || null }))}>
                  <X className="size-4" /> Reject
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Approving records the decision. Add the professor or offering in the Professors / Offerings tabs after checking official sources.</p>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ courses
function CoursesTab() {
  const [search, setSearch] = useState('')
  const debounced = useDebounced(search, 250)
  const q = useAdminQuery<{ id: string; code: string; title: string; description: string | null; is_active: boolean; catalogue_year: string }[]>(['courses', debounced], () => {
    let query = supabase.from('courses').select('id, code, title, description, is_active, catalogue_year').order('code').limit(50)
    if (debounced) query = query.or(`code.ilike.%${debounced.replace(/[,()]/g, '')}%,title.ilike.%${debounced.replace(/[,()]/g, '')}%`)
    return query
  })
  const act = useAction()
  const [editing, setEditing] = useState<{ id: string; title: string; description: string } | null>(null)
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Course records come from the catalogue importer, which will overwrite manual edits on its next run if the catalogue differs. Prefer fixing data at the source
        and re-running the importer; use edits here for urgent corrections only.
      </p>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code or title" className="max-w-xs" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Code</TableHead>
            <TableHead>Title</TableHead>
            <TableHead>Catalogue</TableHead>
            <TableHead>Active</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {q.data?.map((c) => (
            <TableRow key={c.id}>
              <TableCell className="font-medium">{c.code}</TableCell>
              <TableCell>{c.title}</TableCell>
              <TableCell>{c.catalogue_year}</TableCell>
              <TableCell>
                <Checkbox checked={c.is_active} onCheckedChange={(v) => act.mutate(() => supabase.from('courses').update({ is_active: Boolean(v) }).eq('id', c.id))} aria-label={`${c.code} active`} />
              </TableCell>
              <TableCell>
                <Button size="sm" variant="ghost" onClick={() => setEditing({ id: c.id, title: c.title, description: c.description ?? '' })}>
                  Edit
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editing && (
        <div className="space-y-3 rounded-xl border p-4">
          <Label>Title</Label>
          <Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
          <Label>Description</Label>
          <Textarea rows={4} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          <div className="flex gap-2">
            <Button
              onClick={() =>
                act.mutate(() => supabase.from('courses').update({ title: editing.title, description: editing.description || null }).eq('id', editing.id), { onSuccess: () => setEditing(null) })
              }
            >
              Save
            </Button>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ departments
function DepartmentsTab() {
  const { data } = useDepartments()
  const act = useAction()
  const [aliases, setAliases] = useState<Record<string, string>>({})
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Code</TableHead>
          <TableHead>Name</TableHead>
          <TableHead>Search aliases</TableHead>
          <TableHead>Active</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data?.map((d) => (
          <TableRow key={d.id}>
            <TableCell className="font-medium">{d.code}</TableCell>
            <TableCell>{d.name}</TableCell>
            <TableCell>
              <div className="flex gap-2">
                <Input className="h-8 w-48" value={aliases[d.id] ?? d.aliases.join(', ')} onChange={(e) => setAliases({ ...aliases, [d.id]: e.target.value })} />
                {aliases[d.id] !== undefined && (
                  <Button
                    size="sm"
                    onClick={() =>
                      act.mutate(() =>
                        supabase
                          .from('departments')
                          .update({ aliases: aliases[d.id].split(',').map((a) => a.trim().toUpperCase()).filter(Boolean) })
                          .eq('id', d.id),
                      )
                    }
                  >
                    Save
                  </Button>
                )}
              </div>
            </TableCell>
            <TableCell>
              <Checkbox checked={d.is_active} onCheckedChange={(v) => act.mutate(() => supabase.from('departments').update({ is_active: Boolean(v) }).eq('id', d.id))} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

// ------------------------------------------------------------------ professors
function ProfessorsTab() {
  const [search, setSearch] = useState('')
  const { data } = useProfessorSearch(useDebounced(search, 250))
  const act = useAction()
  const [name, setName] = useState('')
  const [dept, setDept] = useState('')
  const uni = useAdminQuery<{ id: string }[]>(['uni'], () => supabase.from('universities').select('id').eq('slug', 'uci'))
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="space-y-3">
        <h3 className="font-semibold">Add a professor</h3>
        <p className="text-sm text-muted-foreground">Only add professors you have confirmed from an official source such as the Schedule of Classes.</p>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
        <Input value={dept} onChange={(e) => setDept(e.target.value)} placeholder="Department (optional)" />
        <Button
          disabled={name.trim().length < 2 || !uni.data?.[0]}
          onClick={() =>
            act.mutate(() => supabase.from('professors').insert({ university_id: uni.data![0].id, name: name.trim(), department_name: dept.trim() || null, source: 'admin' }), {
              onSuccess: () => {
                setName('')
                setDept('')
              },
            })
          }
        >
          <Plus className="size-4" /> Add professor
        </Button>
      </section>
      <section className="space-y-3">
        <h3 className="font-semibold">Find professors</h3>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" />
        <ul className="divide-y rounded-lg border">
          {data?.map((p) => (
            <li key={p.id} className="flex items-center justify-between p-2 text-sm">
              <Link to={`/professors/${p.id}`} className="hover:underline">
                {p.name}
              </Link>
              <span className="text-xs text-muted-foreground">{p.source === 'admin' ? 'Added by admin' : 'Schedule of Classes'}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ offerings
function OfferingsTab() {
  const [courseCode, setCourseCode] = useState('')
  const [profQ, setProfQ] = useState('')
  const [profId, setProfId] = useState('')
  const [termId, setTermId] = useState('')
  const { data: profs } = useProfessorSearch(useDebounced(profQ, 250))
  const { data: terms } = useTerms()
  const act = useAction()
  const course = useAdminQuery<{ id: string; code: string }[]>(['course-lookup', courseCode], () =>
    supabase.from('courses').select('id, code').eq('code_normalized', courseCode.toUpperCase().replace(/[^A-Z0-9]/g, '')).limit(1),
  )
  const recent = useAdminQuery<{ id: string; source: string; course: { code: string }; professor: { name: string }; term: { label: string } }[]>(['offerings-recent'], () =>
    supabase.from('course_offerings').select('id, source, course:courses!inner(code), professor:professors!inner(name), term:academic_terms!inner(label)').neq('source', 'schedule_of_classes').order('created_at', { ascending: false }).limit(20),
  )
  const c = course.data?.[0]
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="space-y-3">
        <h3 className="font-semibold">Add a course offering</h3>
        <p className="text-sm text-muted-foreground">An offering links a course, a professor and a term.</p>
        <Input value={courseCode} onChange={(e) => setCourseCode(e.target.value)} placeholder="Official course code, e.g. COMPSCI 161" />
        <p className="text-xs text-muted-foreground">{courseCode ? (c ? `Found ${c.code}` : 'No exact match yet') : ''}</p>
        <Input value={profQ} onChange={(e) => setProfQ(e.target.value)} placeholder="Search professor" />
        {profs && profQ.length >= 2 && (
          <Select value={profId} onValueChange={setProfId}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Choose professor" />
            </SelectTrigger>
            <SelectContent>
              {profs.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={termId} onValueChange={setTermId}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Choose term" />
          </SelectTrigger>
          <SelectContent>
            {terms?.slice(0, 40).map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button disabled={!c || !profId || !termId} onClick={() => act.mutate(() => supabase.from('course_offerings').insert({ course_id: c!.id, professor_id: profId, term_id: termId, source: 'admin' }))}>
          <Plus className="size-4" /> Add offering
        </Button>
      </section>
      <section>
        <h3 className="mb-3 font-semibold">Manually added offerings</h3>
        {recent.data?.length ? (
          <ul className="divide-y rounded-lg border text-sm">
            {recent.data.map((o) => (
              <li key={o.id} className="flex items-center justify-between p-2">
                <span>
                  {o.course.code} · {o.professor.name} · {o.term.label}
                </span>
                <Button size="icon" variant="ghost" aria-label="Delete offering" onClick={() => confirm('Delete this offering?') && act.mutate(() => supabase.from('course_offerings').delete().eq('id', o.id))}>
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="None yet" />
        )}
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ imports
function ImportsTab() {
  const q = useAdminQuery<
    { id: string; source: string; catalogue_year: string; status: string; started_at: string; courses_inserted: number; courses_updated: number; courses_unchanged: number; courses_deactivated: number; notes: Record<string, unknown> }[]
  >(['imports'], () => supabase.from('catalogue_import_runs').select('*').order('started_at', { ascending: false }).limit(50))
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Imports run from the Python pipeline (see README). Re-running an unchanged import reports every course as unchanged.
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Started</TableHead>
            <TableHead>Source</TableHead>
            <TableHead>Year</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">New</TableHead>
            <TableHead className="text-right">Updated</TableHead>
            <TableHead className="text-right">Unchanged</TableHead>
            <TableHead className="text-right">Deactivated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {q.data?.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{new Date(r.started_at).toLocaleString()}</TableCell>
              <TableCell className="max-w-56 truncate" title={r.source}>
                {r.source}
                {r.notes?.kind === 'offerings' && <span className="block text-xs text-muted-foreground">{String(r.notes.new_offerings)} new offerings</span>}
              </TableCell>
              <TableCell>{r.catalogue_year}</TableCell>
              <TableCell>
                <Badge variant={r.status === 'succeeded' ? 'secondary' : 'destructive'}>{r.status}</Badge>
              </TableCell>
              <TableCell className="text-right tabular-nums">{r.courses_inserted}</TableCell>
              <TableCell className="text-right tabular-nums">{r.courses_updated}</TableCell>
              <TableCell className="text-right tabular-nums">{r.courses_unchanged}</TableCell>
              <TableCell className="text-right tabular-nums">{r.courses_deactivated}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

// ------------------------------------------------------------------ users
function UsersTab() {
  const [search, setSearch] = useState('')
  const debounced = useDebounced(search, 300)
  const q = useAdminQuery<{ id: string; username: string; role: string; created_at: string }[]>(['users', debounced], () => {
    let query = supabase.from('profiles').select('id, username, role, created_at').order('created_at', { ascending: false }).limit(50)
    if (debounced) query = query.ilike('username', `%${debounced}%`)
    return query
  })
  const act = useAction()
  const { user } = useAuth()
  return (
    <div className="space-y-3">
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search username" className="max-w-xs" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>User</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead>Role</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {q.data?.map((u) => (
            <TableRow key={u.id}>
              <TableCell>@{u.username}</TableCell>
              <TableCell>{fmtDate(u.created_at)}</TableCell>
              <TableCell>
                <Select value={u.role} disabled={u.id === user?.id} onValueChange={(v) => act.mutate(() => supabase.rpc('set_user_role', { p_user_id: u.id, p_role: v }))}>
                  <SelectTrigger className="h-8 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="student">Student</SelectItem>
                    <SelectItem value="moderator">Moderator</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export default function AdminPage() {
  const { isAdmin } = useAuth()
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') ?? 'reports'
  const openReports = useAdminQuery<{ id: string }[]>(['open-count'], () => supabase.from('reports').select('id').eq('status', 'open'))
  const pending = useAdminQuery<{ id: string }[]>(['pending-count'], () => supabase.from('content_requests').select('id').eq('status', 'pending'))
  const tabs = [
    ['reports', `Reports${openReports.data?.length ? ` (${openReports.data.length})` : ''}`],
    ['reviews', 'Reviews'],
    ['requests', `Requests${pending.data?.length ? ` (${pending.data.length})` : ''}`],
    ...(isAdmin
      ? [
          ['courses', 'Courses'],
          ['departments', 'Departments'],
          ['professors', 'Professors'],
          ['offerings', 'Offerings'],
          ['imports', 'Imports'],
          ['users', 'Users'],
        ]
      : []),
  ]
  return (
    <Container>
      <PageHeader title="Administration" description={isAdmin ? 'Moderation, catalogue and data management.' : 'Moderation tools.'} />
      <Tabs value={tab} onValueChange={(v) => setSp({ tab: v })}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {tabs.map(([v, l]) => (
            <TabsTrigger key={v} value={v}>
              {l}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="mt-6">
          <TabsContent value="reports"><ReportsTab /></TabsContent>
          <TabsContent value="reviews"><ReviewsTab /></TabsContent>
          <TabsContent value="requests"><RequestsTab /></TabsContent>
          {isAdmin && (
            <>
              <TabsContent value="courses"><CoursesTab /></TabsContent>
              <TabsContent value="departments"><DepartmentsTab /></TabsContent>
              <TabsContent value="professors"><ProfessorsTab /></TabsContent>
              <TabsContent value="offerings"><OfferingsTab /></TabsContent>
              <TabsContent value="imports"><ImportsTab /></TabsContent>
              <TabsContent value="users"><UsersTab /></TabsContent>
            </>
          )}
        </div>
      </Tabs>
      <p className="mt-8 flex items-center gap-1 text-xs text-muted-foreground">
        Every action here is also checked by database policies, and moderation actions are logged.
      </p>
    </Container>
  )
}
