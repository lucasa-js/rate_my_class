/**
 * Data access layer. Every read goes through Supabase views/RPCs whose numbers
 * are derived from individual database rows; nothing is computed or hardcoded
 * on the client except display formatting.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'
import type {
  Course,
  CourseCard,
  CourseProfessor,
  CourseStats,
  Department,
  ExternalOpinion,
  Professor,
  ProfessorSummary,
  PublicProfile,
  Quarter,
  ReviewFeedItem,
  ReviewTag,
  Term,
} from './types'

function unwrap<T>({ data, error }: { data: unknown; error: unknown }): T {
  if (error) throw error
  return data as T
}

// ----------------------------------------------------------------- reference
export function useDepartments() {
  return useQuery({
    queryKey: ['departments'],
    staleTime: 60 * 60 * 1000,
    queryFn: async () =>
      unwrap<Department[]>(await supabase.from('departments').select('id, code, name, aliases, catalogue_url, is_active').order('code')),
  })
}

export function useTags() {
  return useQuery({
    queryKey: ['tags'],
    staleTime: 60 * 60 * 1000,
    queryFn: async () => unwrap<ReviewTag[]>(await supabase.from('review_tags').select('*').order('sort_order')),
  })
}

export function useTerms() {
  return useQuery({
    queryKey: ['terms'],
    staleTime: 60 * 60 * 1000,
    queryFn: async () =>
      unwrap<Term[]>(
        await supabase.from('academic_terms').select('id, year, quarter, label, sort_key, academic_year_start').order('sort_key', { ascending: false }),
      ),
  })
}

// ----------------------------------------------------------------- search
export interface BrowseFilters {
  q?: string
  departments?: string[]
  levels?: string[]
  professorId?: string
  minOverall?: number
  maxDifficulty?: number
  minDifficulty?: number
  maxWorkload?: number
  units?: number
  minReviews?: number
  tags?: string[]
  onlyRated?: boolean
  sort?: string
  page?: number
}

export const PAGE_SIZE = 24

export function useCourseSearch(f: BrowseFilters) {
  return useQuery({
    queryKey: ['search', f],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const sort = f.sort || (f.q ? 'relevance' : 'course_number')
      const rows = unwrap<CourseCard[]>(
        await supabase.rpc('search_courses', {
          p_query: f.q || null,
          p_department_ids: f.departments?.length ? f.departments : null,
          p_levels: f.levels?.length ? f.levels : null,
          p_professor_id: f.professorId || null,
          p_min_overall: f.minOverall ?? null,
          p_max_difficulty: f.maxDifficulty ?? null,
          p_min_difficulty: f.minDifficulty ?? null,
          p_max_workload: f.maxWorkload ?? null,
          p_units: f.units ?? null,
          p_min_reviews: f.minReviews ?? null,
          p_tag_slugs: f.tags?.length ? f.tags : null,
          p_only_rated: f.onlyRated ?? false,
          p_sort: sort === 'course_number' ? 'none' : sort,
          p_limit: PAGE_SIZE,
          p_offset: ((f.page ?? 1) - 1) * PAGE_SIZE,
        }),
      )
      return { rows, total: rows[0]?.total_count ?? 0 }
    },
  })
}

export interface AutocompleteResult {
  courses: { id: string; code: string; title: string; review_count: number }[]
  professors: { id: string; name: string; course_count: number }[]
}

export function useAutocomplete(q: string) {
  return useQuery({
    queryKey: ['autocomplete', q],
    enabled: q.trim().length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => unwrap<AutocompleteResult>(await supabase.rpc('autocomplete', { p_query: q })),
  })
}

export function useHomeHighlights() {
  return useQuery({
    queryKey: ['home'],
    queryFn: async () =>
      unwrap<{
        popular: CourseCard[]
        recently_reviewed: CourseCard[]
        highest_rated: CourseCard[]
        most_challenging: CourseCard[]
        totals: { courses: number; reviews: number; professors: number }
      }>(await supabase.rpc('home_highlights')),
  })
}

// ----------------------------------------------------------------- courses
const COURSE_SELECT = `id, code, code_normalized, course_number, title, description, units_min, units_max, level,
  prerequisite_text, prerequisite_tree, corequisite_text, concurrent_text, restrictions, same_as_text,
  overlaps_text, repeatability, grading_option, ge_text, catalogue_year, catalogue_url, is_active,
  department:departments!inner(id, code, name)`

export function useCourseBySlug(slug: string | undefined) {
  const normalized = (slug ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return useQuery({
    queryKey: ['course', normalized],
    enabled: Boolean(normalized),
    queryFn: async () => {
      const course = unwrap<Course | null>(
        await supabase.from('courses').select(COURSE_SELECT).eq('code_normalized', normalized).maybeSingle(),
      )
      if (course) return course
      // Fall back to student shorthand, e.g. /courses/cs-161.
      const match = unwrap<CourseCard[]>(await supabase.rpc('search_courses', { p_query: normalized, p_limit: 1 }))
      if (!match[0]) return null
      return unwrap<Course | null>(await supabase.from('courses').select(COURSE_SELECT).eq('id', match[0].id).maybeSingle())
    },
  })
}

export function useCoursesByIds(ids: string[]) {
  return useQuery({
    queryKey: ['course-cards', ids],
    enabled: ids.length > 0,
    queryFn: async () => unwrap<CourseCard[]>(await supabase.from('course_cards').select('*').in('id', ids)),
  })
}

export interface StatsFilter {
  professorId?: string | null
  termId?: string | null
  academicYear?: number | null
  quarter?: Quarter | null
  from?: string | null
  to?: string | null
}

export function useCourseStats(courseId: string | undefined, f: StatsFilter = {}) {
  return useQuery({
    queryKey: ['course-stats', courseId, f],
    enabled: Boolean(courseId),
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrap<CourseStats>(
        await supabase.rpc('course_stats', {
          p_course_id: courseId,
          p_professor_id: f.professorId || null,
          p_term_id: f.termId || null,
          p_academic_year_start: f.academicYear ?? null,
          p_quarter: f.quarter || null,
          p_from: f.from || null,
          p_to: f.to || null,
        }),
      ),
  })
}

export function useProfessorSummaries(courseId: string | undefined) {
  return useQuery({
    queryKey: ['professor-summary', courseId],
    enabled: Boolean(courseId),
    queryFn: async () =>
      unwrap<ProfessorSummary[]>(
        await supabase.from('course_professor_summary').select('*').eq('course_id', courseId!).order('review_count', { ascending: false }),
      ),
  })
}

export function useCourseProfessors(courseId: string | undefined) {
  return useQuery({
    queryKey: ['course-professors', courseId],
    enabled: Boolean(courseId),
    queryFn: async () =>
      unwrap<CourseProfessor[]>(
        await supabase
          .from('course_professors')
          .select('*')
          .eq('course_id', courseId!)
          .order('latest_term_sort_key', { ascending: false }),
      ),
  })
}

export function useCourseOfferingTerms(courseId: string | undefined) {
  return useQuery({
    queryKey: ['course-offerings', courseId],
    enabled: Boolean(courseId),
    queryFn: async () =>
      unwrap<{ professor_id: string; term: Term }[]>(
        await supabase
          .from('course_offerings')
          .select('professor_id, term:academic_terms!inner(id, year, quarter, label, sort_key, academic_year_start)')
          .eq('course_id', courseId!),
      ),
  })
}

export function useRelatedCourses(courseId: string | undefined) {
  return useQuery({
    queryKey: ['related', courseId],
    enabled: Boolean(courseId),
    queryFn: async () => {
      const [prereqs, dependents, cross] = await Promise.all([
        supabase
          .from('course_prerequisites')
          .select('kind, required_code, min_grade, required_course:courses!course_prerequisites_required_course_id_fkey(id, code, title)')
          .eq('course_id', courseId!),
        supabase
          .from('course_prerequisites')
          .select('kind, course:courses!course_prerequisites_course_id_fkey(id, code, title, is_active)')
          .eq('required_course_id', courseId!)
          .eq('kind', 'prerequisite'),
        supabase
          .from('course_cross_listings')
          .select('cross_listed_code, target:courses!course_cross_listings_cross_listed_course_id_fkey(id, code, title)')
          .eq('course_id', courseId!),
      ])
      return {
        prerequisites: unwrap(prereqs) as unknown as {
          kind: string
          required_code: string
          min_grade: string | null
          required_course: { id: string; code: string; title: string } | null
        }[],
        leadsTo: (unwrap(dependents) as unknown as { course: { id: string; code: string; title: string; is_active: boolean } }[])
          .map((d) => d.course)
          .filter((c) => c.is_active),
        crossListed: unwrap(cross) as unknown as {
          cross_listed_code: string
          target: { id: string; code: string; title: string } | null
        }[],
      }
    },
  })
}

export function useExternalOpinions(courseId: string | undefined) {
  return useQuery({
    queryKey: ['external-opinions', courseId],
    enabled: Boolean(courseId),
    queryFn: async () =>
      unwrap<ExternalOpinion[]>(
        await supabase
          .from('external_opinions')
          .select('id, course_id, course_code_raw, professor_name_raw, term_raw, body, position, experience, source:external_opinion_sources!inner(slug, name, description, file_name)')
          .eq('course_id', courseId!)
          .order('position'),
      ),
  })
}

// ----------------------------------------------------------------- reviews
export interface ReviewQuery {
  courseId?: string
  authorId?: string
  professorId?: string | null
  termId?: string | null
  academicYear?: number | null
  quarter?: Quarter | null
  from?: string | null
  to?: string | null
  sort?: string
  limit?: number
}

export function useReviews(q: ReviewQuery, enabled = true) {
  return useQuery({
    queryKey: ['reviews', q],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let query = supabase.from('review_feed').select('*')
      if (q.courseId) query = query.eq('course_id', q.courseId)
      if (q.authorId) query = query.eq('author_id', q.authorId)
      if (q.professorId) query = query.eq('professor_id', q.professorId)
      if (q.termId) query = query.eq('term_id', q.termId)
      if (q.academicYear) query = query.eq('academic_year_start', q.academicYear)
      if (q.quarter) query = query.eq('term_quarter', q.quarter)
      if (q.from) query = query.gte('created_at', q.from)
      if (q.to) query = query.lt('created_at', new Date(new Date(q.to).getTime() + 86_400_000).toISOString())
      switch (q.sort) {
        case 'recent':
          query = query.order('created_at', { ascending: false })
          break
        case 'highest':
          query = query.order('overall_rating', { ascending: false }).order('created_at', { ascending: false })
          break
        case 'lowest':
          query = query.order('overall_rating', { ascending: true }).order('created_at', { ascending: false })
          break
        case 'hardest':
          query = query.order('difficulty_rating', { ascending: false }).order('created_at', { ascending: false })
          break
        case 'easiest':
          query = query.order('difficulty_rating', { ascending: true }).order('created_at', { ascending: false })
          break
        default:
          query = query.order('helpfulness_score', { ascending: false }).order('created_at', { ascending: false })
      }
      return unwrap<ReviewFeedItem[]>(await query.limit(q.limit ?? 50))
    },
  })
}

export function useRecentReviews(limit = 6) {
  return useReviews({ sort: 'recent', limit })
}

/** The signed-in user's own reviews, including anonymous ones (from the base table via RLS). */
export function useMyReviews(userId: string | undefined) {
  return useQuery({
    queryKey: ['my-reviews', userId],
    enabled: Boolean(userId),
    queryFn: async () =>
      unwrap<
        {
          id: string
          course_id: string
          overall_rating: number
          difficulty_rating: number
          is_anonymous: boolean
          status: string
          body: string
          created_at: string
          course: { code: string; title: string }
          term: { label: string }
          professor: { name: string } | null
        }[]
      >(
        await supabase
          .from('reviews')
          .select('id, course_id, overall_rating, difficulty_rating, is_anonymous, status, body, created_at, course:courses!inner(code, title), term:academic_terms!inner(label), professor:professors(name)')
          .eq('user_id', userId!)
          .order('created_at', { ascending: false }),
      ),
  })
}

export function useVote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ reviewId, userId, value, current }: { reviewId: string; userId: string; value: 1 | -1; current: 1 | -1 | null }) => {
      if (current === value) {
        unwrap(await supabase.from('review_votes').delete().eq('review_id', reviewId).eq('user_id', userId))
        return null
      }
      unwrap(
        await supabase.from('review_votes').upsert({ review_id: reviewId, user_id: userId, value }, { onConflict: 'review_id,user_id' }),
      )
      return value
    },
    onMutate: async ({ reviewId, value, current }) => {
      // Optimistic update so vote totals change immediately.
      await qc.cancelQueries({ queryKey: ['reviews'] })
      const snapshots = qc.getQueriesData<ReviewFeedItem[]>({ queryKey: ['reviews'] })
      const next = current === value ? null : value
      for (const [key, list] of snapshots) {
        if (!list) continue
        qc.setQueryData<ReviewFeedItem[]>(
          key,
          list.map((r) => {
            if (r.id !== reviewId) return r
            const up = r.upvotes - (current === 1 ? 1 : 0) + (next === 1 ? 1 : 0)
            const down = r.downvotes - (current === -1 ? 1 : 0) + (next === -1 ? 1 : 0)
            return { ...r, my_vote: next, upvotes: up, downvotes: down, helpfulness_score: up - down }
          }),
        )
      }
      return { snapshots }
    },
    onError: (_e, _v, ctx) => {
      for (const [key, data] of ctx?.snapshots ?? []) qc.setQueryData(key, data)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['reviews'] }),
  })
}

// ----------------------------------------------------------------- bookmarks
export function useBookmarks(userId: string | undefined) {
  return useQuery({
    queryKey: ['bookmarks', userId],
    enabled: Boolean(userId),
    queryFn: async () =>
      unwrap<{ course_id: string; created_at: string }[]>(
        await supabase.from('bookmarks').select('course_id, created_at').eq('user_id', userId!).order('created_at', { ascending: false }),
      ),
  })
}

export function useToggleBookmark(userId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ courseId, bookmarked }: { courseId: string; bookmarked: boolean }) => {
      if (!userId) throw new Error('Sign in to bookmark courses.')
      if (bookmarked) unwrap(await supabase.from('bookmarks').delete().eq('user_id', userId).eq('course_id', courseId))
      else unwrap(await supabase.from('bookmarks').insert({ user_id: userId, course_id: courseId }))
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['bookmarks', userId] }),
  })
}

// ----------------------------------------------------------------- profiles
export function usePublicProfile(username: string | undefined) {
  return useQuery({
    queryKey: ['profile', username],
    enabled: Boolean(username),
    queryFn: async () =>
      unwrap<PublicProfile | null>(await supabase.from('public_profiles').select('*').ilike('username', username!).maybeSingle()),
  })
}

export function useProfessor(id: string | undefined) {
  return useQuery({
    queryKey: ['professor', id],
    enabled: Boolean(id),
    queryFn: async () => {
      const prof = unwrap<Professor | null>(
        await supabase.from('professors').select('id, name, department_name, title, external_id, source').eq('id', id!).maybeSingle(),
      )
      const courses = unwrap<
        { course_id: string; code: string; title: string; terms_taught: number; latest_term: string | null; review_count: number; avg_overall: number | null; avg_difficulty: number | null }[]
      >(await supabase.rpc('professor_courses', { p_professor_id: id }))
      return { prof, courses }
    },
  })
}

export function useProfessorSearch(q: string) {
  return useQuery({
    queryKey: ['professor-search', q],
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrap<Professor[]>(
        await supabase.from('professors').select('id, name, department_name, title, external_id, source').ilike('name', `%${q.trim()}%`).order('name').limit(20),
      ),
  })
}
