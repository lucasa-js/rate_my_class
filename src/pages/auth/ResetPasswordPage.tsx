import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { AuthShell } from './AuthShell'

/** Supabase signs the user in from the recovery link; they then pick a new password. */
export default function ResetPasswordPage() {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('Use at least 8 characters.')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return setError(error.message)
    toast.success('Password updated')
    navigate('/profile')
  }
  return (
    <AuthShell title="Choose a new password">
      {!loading && !user ? (
        <p className="text-sm text-muted-foreground">This reset link is invalid or has expired. Request a new one from the log-in page.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="password">New password</Label>
            <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <Button type="submit" className="w-full">
            Update password
          </Button>
        </form>
      )}
    </AuthShell>
  )
}
