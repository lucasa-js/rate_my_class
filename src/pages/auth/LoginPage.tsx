import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { AuthShell } from './AuthShell'

/** Only allow same-site relative redirects. */
export function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

export default function LoginPage() {
  const [sp] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const next = safeNext(sp.get('next'))

  useEffect(() => {
    if (user) navigate(next, { replace: true })
  }, [user, next, navigate])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (error) {
      setUnconfirmed(/confirm/i.test(error.message))
      setError(/invalid/i.test(error.message) ? 'Incorrect email or password.' : error.message)
    }
  }

  async function resend() {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: `${window.location.origin}/profile` } })
    setError(error ? error.message : 'Verification email sent. Check your inbox.')
  }

  return (
    <AuthShell title="Log in" description="Welcome back. Log in to review, vote and bookmark." footer={<>New here? <Link to="/signup" className="text-primary hover:underline">Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <Alert variant={unconfirmed ? 'default' : 'destructive'}>
            <AlertDescription>
              {error}
              {unconfirmed && (
                <Button type="button" variant="link" className="h-auto p-0" onClick={resend}>
                  Resend verification email
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" />} Log in
        </Button>
      </form>
    </AuthShell>
  )
}
