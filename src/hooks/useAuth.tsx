import type { Session, User } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import type { AppRole } from '@/lib/types'

export interface MyProfile {
  id: string
  username: string
  avatar_url: string | null
  university_id: string | null
  major: string | null
  graduation_year: number | null
  bio: string | null
  role: AppRole
  email_verified: boolean
  verified_university_id: string | null
}

interface AuthState {
  session: Session | null
  user: User | null
  profile: MyProfile | null
  loading: boolean
  isStaff: boolean
  isAdmin: boolean
  refreshProfile: () => Promise<unknown>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const qc = useQueryClient()

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      qc.invalidateQueries()
    })
    return () => data.subscription.unsubscribe()
  }, [qc])

  const userId = session?.user.id
  const profileQuery = useQuery({
    queryKey: ['my-profile', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, username, avatar_url, university_id, major, graduation_year, bio, role, email_verified, verified_university_id')
        .eq('id', userId!)
        .maybeSingle()
      if (error) throw error
      return data as MyProfile | null
    },
  })

  const value = useMemo<AuthState>(() => {
    const profile = profileQuery.data ?? null
    return {
      session,
      user: session?.user ?? null,
      profile,
      loading: !ready || (Boolean(userId) && profileQuery.isLoading),
      isStaff: profile?.role === 'admin' || profile?.role === 'moderator',
      isAdmin: profile?.role === 'admin',
      refreshProfile: () => profileQuery.refetch(),
      signOut: async () => {
        await supabase.auth.signOut()
        qc.clear()
      },
    }
  }, [session, ready, userId, profileQuery, qc])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
