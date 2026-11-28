import { BadgeCheck, Loader2, MailCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase'
import { AuthShell } from './AuthShell'

export default function SignupPage() {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const isUci = /@(.+\.)?uci\.edu$/i.test(email.trim())

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return setError('Usernames are 3–24 letters, numbers or underscores.')
    if (password.length < 8) return setError('Use a password with at least 8 characters.')
    setBusy(true)
    const { data: taken } = await supabase.from('profiles').select('id').ilike('username', username).maybeSingle()
    if (taken) {
      setBusy(false)
      return setError('That username is taken.')
    }
    const { error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { username }, emailRedirectTo: `${window.location.origin}/profile` },
    })
    setBusy(false)
    if (error) return setError(error.message)
    setSent(true)
  }

  if (sent) {
    return (
      <AuthShell title="Check your email">
        <div className="flex flex-col items-center gap-3 text-center">
          <MailCheck className="size-10 text-primary" />
          <p>
            We sent a verification link to <strong>{email}</strong>. Click it to activate your account.
          </p>
          <p className="text-sm text-muted-foreground">Didn’t get it? Check spam, or log in to resend it.</p>
          <Button asChild variant="outline">
            <Link to="/login">Go to log in</Link>
          </Button>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="Create an account"
      description="Anyone can browse. An account lets you write reviews, vote and bookmark courses."
      footer={<>Already have an account? <Link to="/login" className="text-primary hover:underline">Log in</Link></>}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <p className={`flex items-start gap-1.5 text-xs ${isUci ? 'text-primary' : 'text-muted-foreground'}`}>
            <BadgeCheck className="mt-px size-3.5 shrink-0" />
            {isUci
              ? 'UCI address: you’ll get the verified UCI email badge once you confirm it.'
              : 'Use your @uci.edu address to get a verified UCI email badge. The badge proves you own the address, not that you took a course.'}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="username">Username</Label>
          <Input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} required />
          <p className="text-xs text-muted-foreground">Public. Your email is never shown. You can still post reviews anonymously.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" />} Create account
        </Button>
        <p className="text-xs text-muted-foreground">
          By signing up you agree to follow the <Link to="/about#guidelines" className="text-primary hover:underline">review guidelines</Link>.
        </p>
      </form>
    </AuthShell>
  )
}
