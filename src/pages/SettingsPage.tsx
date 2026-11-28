import { useQuery } from '@tanstack/react-query'
import { Loader2, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PageHeader } from '@/components/common/States'
import { Container } from '@/components/layout/Layout'
import { UserAvatar } from '@/components/layout/Navbar'
import { friendlyError, supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'

const NONE = '__none'

export default function SettingsPage() {
  const { user, profile, refreshProfile, signOut } = useAuth()
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const { data: universities } = useQuery({
    queryKey: ['universities'],
    queryFn: async () => (await supabase.from('universities').select('id, short_name, name').order('name')).data ?? [],
  })
  const [form, setForm] = useState({ username: '', major: '', graduation_year: '', bio: '', university_id: '' })
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')

  useEffect(() => {
    if (profile)
      setForm({
        username: profile.username,
        major: profile.major ?? '',
        graduation_year: profile.graduation_year ? String(profile.graduation_year) : '',
        bio: profile.bio ?? '',
        university_id: profile.university_id ?? '',
      })
  }, [profile])

  if (!user || !profile) return null

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault()
    if (!/^[A-Za-z0-9_]{3,24}$/.test(form.username)) return toast.error('Usernames are 3–24 letters, numbers or underscores.')
    const year = form.graduation_year ? Number(form.graduation_year) : null
    if (year !== null && (year < 1960 || year > 2100)) return toast.error('Enter a valid graduation year.')
    setSaving(true)
    const { error } = await supabase
      .from('profiles')
      .update({ username: form.username, major: form.major || null, graduation_year: year, bio: form.bio || null, university_id: form.university_id || null })
      .eq('id', user!.id)
    setSaving(false)
    if (error) return toast.error(error.code === '23505' ? 'That username is taken.' : friendlyError(error))
    toast.success('Profile saved')
    refreshProfile()
  }

  async function uploadAvatar(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) return toast.error('Use a PNG, JPEG, WebP or GIF image.')
    if (file.size > 2 * 1024 * 1024) return toast.error('Images must be under 2 MB.')
    setUploading(true)
    const ext = file.type.split('/')[1]
    const path = `${user!.id}/avatar-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type })
    if (error) {
      setUploading(false)
      return toast.error(friendlyError(error))
    }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path)
    const { error: upErr } = await supabase.from('profiles').update({ avatar_url: data.publicUrl }).eq('id', user!.id)
    setUploading(false)
    if (upErr) return toast.error(friendlyError(upErr))
    toast.success('Profile picture updated')
    refreshProfile()
  }

  async function removeAvatar() {
    await supabase.from('profiles').update({ avatar_url: null }).eq('id', user!.id)
    refreshProfile()
  }

  async function changeEmail(e: React.FormEvent) {
    e.preventDefault()
    const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: `${window.location.origin}/profile` })
    if (error) return toast.error(error.message)
    toast.success('Check both inboxes to confirm the change.')
    setEmail('')
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault()
    if (password.length < 8) return toast.error('Use at least 8 characters.')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return toast.error(error.message)
    toast.success('Password updated')
    setPassword('')
  }

  async function deleteAccount() {
    const { error } = await supabase.rpc('delete_my_account')
    if (error) return toast.error(friendlyError(error))
    await signOut()
    toast.success('Your account and reviews were deleted.')
    navigate('/')
  }

  return (
    <Container className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Your profile, account and privacy." />

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Shown on your public profile and non-anonymous reviews.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-6 flex items-center gap-4">
            <UserAvatar username={profile.username} url={profile.avatar_url} className="size-16" />
            <div className="flex gap-2">
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])} />
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Upload picture
              </Button>
              {profile.avatar_url && (
                <Button variant="ghost" size="sm" onClick={removeAvatar}>
                  Remove
                </Button>
              )}
            </div>
          </div>
          <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="username">Username</Label>
              <Input id="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} maxLength={24} />
            </div>
            <div className="space-y-1.5">
              <Label>University</Label>
              <Select value={form.university_id || NONE} onValueChange={(v) => setForm({ ...form, university_id: v === NONE ? '' : v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not specified</SelectItem>
                  {(universities ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="major">Major</Label>
              <Input id="major" value={form.major} onChange={(e) => setForm({ ...form, major: e.target.value })} maxLength={80} placeholder="e.g. Computer Science" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grad">Expected graduation year</Label>
              <Input id="grad" type="number" inputMode="numeric" value={form.graduation_year} onChange={(e) => setForm({ ...form, graduation_year: e.target.value })} placeholder="e.g. 2028" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="bio">Bio (optional)</Label>
              <Textarea id="bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} maxLength={500} rows={3} />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" />} Save profile
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>
            Signed in as {user.email}. Your email is never shown to other users.
            {profile.verified_university_id
              ? ' Your UCI email is verified.'
              : ' Sign up or switch to a confirmed @uci.edu address to get the verified UCI email badge.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <form onSubmit={changeEmail} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="email">New email</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <Button type="submit" variant="outline">
              Change email
            </Button>
          </form>
          <form onSubmit={changePassword} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="password">New password</Label>
              <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
            </div>
            <Button type="submit" variant="outline">
              Change password
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Privacy & account deletion</CardTitle>
          <CardDescription>
            Anonymous reviews hide your identity from everyone, but stay linked to your account internally for editing and abuse prevention. Deleting your
            account permanently removes your profile, reviews, votes, bookmarks and reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="size-4" /> Delete my account
          </Button>
        </CardContent>
      </Card>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete your account?</DialogTitle>
            <DialogDescription>This cannot be undone. Type your username to confirm.</DialogDescription>
          </DialogHeader>
          <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={profile.username} aria-label="Type your username to confirm" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={confirmText !== profile.username} onClick={deleteAccount}>
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Container>
  )
}
