import type { PromptKey, Quarter, RatingKey, TriQuestion } from './types'

export const APP_NAME = 'RateMyCourse'

export const RATING_CATEGORIES: {
  key: RatingKey
  column: string
  label: string
  description: string
  low: string
  high: string
  /** Neutral scales describe intensity, not quality (difficulty, workload). */
  neutral?: boolean
  required?: boolean
}[] = [
  { key: 'overall', column: 'overall_rating', label: 'Overall', description: 'Overall satisfaction with the course.', low: 'Very unsatisfied', high: 'Very satisfied', required: true },
  { key: 'difficulty', column: 'difficulty_rating', label: 'Difficulty', description: 'How academically challenging the course was. A high score is not a bad thing.', low: 'Very easy', high: 'Very hard', neutral: true, required: true },
  { key: 'workload', column: 'workload_rating', label: 'Workload', description: 'Amount of required work. A heavy course can still be excellent.', low: 'Very light', high: 'Very heavy', neutral: true, required: true },
  { key: 'organization', column: 'organization_rating', label: 'Organization', description: 'How well the course was structured and run.', low: 'Chaotic', high: 'Very organized', required: true },
  { key: 'content', column: 'content_rating', label: 'Course content', description: 'Quality and relevance of the material.', low: 'Poor', high: 'Excellent', required: true },
  { key: 'usefulness', column: 'usefulness_rating', label: 'Practical usefulness', description: 'Usefulness for careers, projects and later courses.', low: 'Not useful', high: 'Very useful', required: true },
  { key: 'grading_fairness', column: 'grading_fairness_rating', label: 'Grading fairness', description: 'How fair and transparent grading was.', low: 'Unfair', high: 'Very fair', required: true },
  { key: 'enjoyability', column: 'enjoyability_rating', label: 'Enjoyability', description: 'How enjoyable the course was.', low: 'Not at all', high: 'Very enjoyable', required: true },
  { key: 'teaching_quality', column: 'teaching_quality_rating', label: 'Teaching quality', description: 'Quality of instruction from the professor you selected.', low: 'Poor', high: 'Excellent' },
]

export const TRI_QUESTIONS: { key: TriQuestion; label: string; short: string; requiresProfessor?: boolean }[] = [
  { key: 'would_recommend', label: 'Would you recommend this course?', short: 'Would recommend' },
  { key: 'would_take_again', label: 'Would you take this course with the same professor again?', short: 'Would take again (same professor)', requiresProfessor: true },
  { key: 'attendance_mandatory', label: 'Was lecture attendance mandatory?', short: 'Attendance mandatory' },
  { key: 'lectures_recorded', label: 'Were lectures recorded?', short: 'Lectures recorded' },
  { key: 'curve_applied', label: 'Was a grading curve applied?', short: 'Curve applied' },
  { key: 'group_project', label: 'Was there a significant group project?', short: 'Significant group project' },
  { key: 'extra_prior_knowledge', label: 'Was prior knowledge beyond the listed prerequisites necessary?', short: 'Needed knowledge beyond prereqs' },
]

export const PROMPTS: { key: PromptKey; label: string }[] = [
  { key: 'know_before', label: 'What should students know before taking this course?' },
  { key: 'assignments_exams', label: 'How difficult were the assignments and exams?' },
  { key: 'teaching', label: 'How did the professor teach the material?' },
  { key: 'time_spent', label: 'How much time did you spend on the course?' },
  { key: 'advice', label: 'What advice would you give future students?' },
]

export const QUARTERS: { value: Quarter; label: string }[] = [
  { value: 'fall', label: 'Fall' },
  { value: 'winter', label: 'Winter' },
  { value: 'spring', label: 'Spring' },
  { value: 'summer', label: 'Summer' },
]

export const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F', 'P', 'NP', 'S', 'U', 'W'] as const

export const MAX_TAGS = 5
export const MAX_COMPARE = 4

export const LEVEL_LABELS = {
  lower_division: 'Lower division',
  upper_division: 'Upper division',
  graduate: 'Graduate',
} as const

export const BROWSE_SORTS = [
  { value: 'relevance', label: 'Best match' },
  { value: 'course_number', label: 'Course number' },
  { value: 'highest_rated', label: 'Highest rated' },
  { value: 'lowest_rated', label: 'Lowest rated' },
  { value: 'easiest', label: 'Easiest' },
  { value: 'hardest', label: 'Hardest' },
  { value: 'lightest_workload', label: 'Lightest workload' },
  { value: 'heaviest_workload', label: 'Heaviest workload' },
  { value: 'most_reviewed', label: 'Most reviewed' },
  { value: 'alphabetical', label: 'Alphabetical' },
] as const

export const REVIEW_SORTS = [
  { value: 'helpful', label: 'Most helpful' },
  { value: 'recent', label: 'Most recent' },
  { value: 'highest', label: 'Highest rated' },
  { value: 'lowest', label: 'Lowest rated' },
  { value: 'hardest', label: 'Highest difficulty' },
  { value: 'easiest', label: 'Lowest difficulty' },
] as const

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment or personal attack' },
  { value: 'offensive_language', label: 'Offensive language' },
  { value: 'personal_information', label: 'Personal information' },
  { value: 'irrelevant', label: 'Irrelevant content' },
  { value: 'suspected_fake', label: 'Suspected fake review' },
] as const

/** Below this many reviews a statistic is marked as a small sample. */
export const SMALL_SAMPLE = 5
