import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isSupabaseConfigured = Boolean(url && anonKey)

// Only the public anon key is ever used in the browser. The service-role key
// lives exclusively in the Python import scripts' environment.
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

/** Turn a Supabase/PostgREST error into a message a student can act on. */
export function friendlyError(err: unknown): string {
  const e = err as { message?: string; code?: string; details?: string } | null
  if (!e) return 'Something went wrong.'
  if (e.code === '23505') {
    if (e.message?.includes('reviews_one_per_offering')) {
      return 'You already reviewed this course for that professor and term. You can edit your existing review instead.'
    }
    return 'That already exists.'
  }
  if (e.code === '42501') return e.message?.startsWith('new row') ? 'You do not have permission to do that.' : e.message ?? 'Not allowed.'
  return e.message ?? 'Something went wrong.'
}
