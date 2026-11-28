export type CourseLevel = 'lower_division' | 'upper_division' | 'graduate'
export type Quarter = 'winter' | 'spring' | 'summer' | 'fall'
export type TriState = 'yes' | 'no' | 'na'
export type AppRole = 'student' | 'moderator' | 'admin'

export interface Department {
  id: string
  code: string
  name: string
  aliases: string[]
  catalogue_url: string | null
  is_active: boolean
}

export interface CourseCard {
  id: string
  code: string
  course_number: string
  title: string
  level: CourseLevel
  units_min: number | null
  units_max: number | null
  department_id: string
  department_code: string
  department_name: string
  review_count: number
  avg_overall: number | null
  avg_difficulty: number | null
  avg_workload: number | null
  avg_hours_per_week: number | null
  recommend_pct: number | null
  top_tags: string[]
  total_count?: number
}

export interface PrereqNode {
  and?: PrereqNode[]
  or?: PrereqNode[]
  course?: string
  text?: string
  min_grade?: string
  note?: string
}

export interface Course {
  id: string
  code: string
  code_normalized: string
  course_number: string
  title: string
  description: string | null
  units_min: number | null
  units_max: number | null
  level: CourseLevel
  prerequisite_text: string | null
  prerequisite_tree: { required?: PrereqNode | null; recommended?: PrereqNode | null } | null
  corequisite_text: string | null
  concurrent_text: string | null
  restrictions: string | null
  same_as_text: string | null
  overlaps_text: string | null
  repeatability: string | null
  grading_option: string | null
  ge_text: string | null
  catalogue_year: string
  catalogue_url: string | null
  is_active: boolean
  department: { id: string; code: string; name: string }
}

export interface YesNo {
  yes: number
  no: number
  na: number
  pct_yes: number | null
}

export interface CourseStats {
  review_count: number
  averages: Record<RatingKey, number | null>
  response_counts: Record<string, number>
  avg_hours_per_week: number | null
  distribution: { rating: number; count: number }[]
  difficulty_distribution: { rating: number; count: number }[]
  yes_no: Partial<Record<TriQuestion, YesNo>>
  tags: { slug: string; label: string; count: number }[]
  grade_reports: number
  grade_threshold: number
  grades: Record<string, number> | null
  first_review_at: string | null
  last_review_at: string | null
}

export type RatingKey =
  | 'overall'
  | 'difficulty'
  | 'workload'
  | 'organization'
  | 'content'
  | 'usefulness'
  | 'grading_fairness'
  | 'enjoyability'
  | 'teaching_quality'

export type TriQuestion =
  | 'would_recommend'
  | 'would_take_again'
  | 'attendance_mandatory'
  | 'lectures_recorded'
  | 'curve_applied'
  | 'group_project'
  | 'extra_prior_knowledge'

export interface ProfessorSummary {
  course_id: string
  professor_id: string
  professor_name: string
  review_count: number
  avg_overall: number | null
  avg_difficulty: number | null
  avg_workload: number | null
  avg_teaching_quality: number | null
  avg_grading_fairness: number | null
  avg_hours_per_week: number | null
  recommend_pct: number | null
  take_again_pct: number | null
  last_reviewed_at: string | null
}

export interface ReviewFeedItem {
  id: string
  course_id: string
  course_code: string
  course_title: string
  professor_id: string | null
  professor_name: string | null
  term_id: string
  term_label: string
  term_year: number
  term_quarter: Quarter
  academic_year_start: number
  overall_rating: number
  difficulty_rating: number
  workload_rating: number
  organization_rating: number | null
  content_rating: number | null
  usefulness_rating: number | null
  grading_fairness_rating: number | null
  enjoyability_rating: number | null
  teaching_quality_rating: number | null
  hours_per_week: number | null
  would_recommend: TriState | null
  would_take_again: TriState | null
  attendance_mandatory: TriState | null
  lectures_recorded: TriState | null
  curve_applied: TriState | null
  group_project: TriState | null
  extra_prior_knowledge: TriState | null
  body: string
  prompt_responses: Partial<Record<PromptKey, string>>
  is_anonymous: boolean
  author_id: string | null
  author_username: string | null
  author_avatar_url: string | null
  author_has_verified_school_email: boolean
  is_mine: boolean
  my_vote: -1 | 1 | null
  upvotes: number
  downvotes: number
  helpfulness_score: number
  tag_slugs: string[]
  created_at: string
  edited_at: string | null
}

export type PromptKey = 'know_before' | 'assignments_exams' | 'teaching' | 'time_spent' | 'advice'

export interface ReviewTag {
  id: number
  slug: string
  label: string
  sort_order: number
}

export interface Term {
  id: string
  year: number
  quarter: Quarter
  label: string
  sort_key: number
  academic_year_start: number
}

export interface Professor {
  id: string
  name: string
  department_name: string | null
  title: string | null
  external_id: string | null
  source: string
}

export interface CourseProfessor {
  course_id: string
  professor_id: string
  professor_name: string
  latest_term_sort_key: number
  from_schedule: boolean
}

export interface PublicProfile {
  id: string
  username: string
  avatar_url: string | null
  major: string | null
  graduation_year: number | null
  bio: string | null
  university_id: string | null
  university_short_name: string | null
  has_verified_school_email: boolean
  verified_university_short_name: string | null
  role: AppRole
  created_at: string
  public_review_count: number
  helpful_votes_received: number
}

export interface ExternalOpinion {
  id: string
  course_id: string | null
  course_code_raw: string
  professor_name_raw: string | null
  term_raw: string | null
  body: string
  position: number
  experience: 'firsthand' | 'secondhand' | 'unknown'
  source: { slug: string; name: string; description: string; file_name: string | null }
}
