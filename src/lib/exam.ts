import { supabase, UserProfile, UserRole } from './supabase'
import { computeSubmissionScores, allManualGraded } from './examGrading'
import type { ExamMode, ScoringStrategyId, ScoringParams } from './examScoring'
import { createAssessment, upsertAssessmentMarks, fetchStudentMembers } from './classrooms'
import { compressImageIfNeeded } from './imageCompression'
import { DIRECTORY_COLUMNS, PROFILE_COLUMNS, profileDirectory } from './profileColumns'

// ============================================================
// Exam App — shared types
//
// Types mirror the columns created by supabase-migrations/add_exam_app.sql
// and add_exam_modes_and_access.sql. Data-access functions live at the
// bottom of this file. The scoring engine (exam modes, question kinds,
// strategies) lives in ./examScoring.
// ============================================================

export type QuestionType = 'subjective' | 'objective' | 'mcq' | 'true_false' | 'integer'

export type SubmissionStatus = 'not_started' | 'in_progress' | 'submitted' | 'graded'

/** A single selectable choice for an MCQ. Stored in exam_questions.options. */
export interface QuestionOption {
  id: string
  text: string
}

/**
 * Shape of exam_questions.correct_answer (jsonb), by question type:
 *   - mcq        -> string[]  (option ids; one element unless multiple_select)
 *   - true_false -> boolean
 *   - integer    -> number    (the numeric key)
 *   - objective  -> string    (reference answer; manual-graded)
 *   - subjective -> null
 */
export type CorrectAnswer = string[] | boolean | string | number | null

/**
 * Shape of exam_answers.response (jsonb), by question type:
 *   - subjective / objective -> string   (typed answer text)
 *   - mcq                    -> string[] (selected option ids)
 *   - true_false             -> boolean
 *   - integer                -> number   (typed numeric answer)
 */
export type AnswerResponse = string | string[] | boolean | number | null

export interface Exam {
  id: string
  title: string
  description: string | null
  subject: string | null
  grade: number | null
  created_by: string | null
  duration_minutes: number | null
  start_at: string | null
  end_at: string | null
  due_at: string | null
  exam_mode: ExamMode
  total_marks: number
  is_pyq: boolean
  results_published: boolean
  /**
   * Auto-publish each student's result the moment they submit. Only valid on
   * exams whose questions are all auto-graded (no manual kinds).
   */
  immediate_results: boolean
  /**
   * Preset moment an immediate-results exam publishes results exam-wide and
   * moves to the Closed section. Ignored on manually graded exams, which
   * close when the teacher publishes results.
   */
  auto_close_at: string | null
  is_closed: boolean
  closed_at: string | null
  /** EduPoints a student earns per mark scored, in their classroom for the
   *  exam's subject, once their result is out (add_edu_points_from_marks.sql). */
  edu_points_per_mark: number
  created_at: string
  updated_at: string
}

export interface ExamQuestion {
  id: string
  exam_id: string
  position: number
  type: QuestionType
  prompt: string
  marks: number
  options: QuestionOption[] | null
  correct_answer: CorrectAnswer
  multiple_select: boolean
  scoring_strategy: ScoringStrategyId | null
  scoring_params: ScoringParams | null
  /** Public URL of an attached figure (diagram, graph, …), if any. */
  image_url: string | null
  created_at: string
}

/**
 * Student-safe question (no correct_answer) — the shape returned by the
 * get_exam_questions_for_student RPC used during exam-taking.
 */
export type StudentExamQuestion = Omit<ExamQuestion, 'correct_answer' | 'created_at'>

/** A row in exam_audiences: targets EITHER a homeroom OR an individual. */
export interface ExamAudience {
  id: string
  exam_id: string
  homeroom_id: string | null
  user_id: string | null
  created_at: string
}

export interface ExamGrader {
  id: string
  exam_id: string
  teacher_id: string
  added_by: string | null
  created_at: string
  teacher?: UserProfile
}

export interface ExamSubmission {
  id: string
  exam_id: string
  student_id: string
  started_at: string | null
  submitted_at: string | null
  status: SubmissionStatus
  is_absent: boolean
  auto_score: number | null
  manual_score: number | null
  total_score: number | null
  max_score: number | null
  graded_by: string | null
  graded_at: string | null
  created_at: string
  updated_at: string
  student?: UserProfile
}

export interface ExamAnswer {
  id: string
  submission_id: string
  question_id: string
  response: AnswerResponse
  awarded_marks: number | null
  is_correct: boolean | null
  remark: string | null
  graded_by: string | null
  created_at: string
  updated_at: string
}

/** A snapshot of a question stored inside an exam_templates.questions array. */
export interface TemplateQuestion {
  type: QuestionType
  prompt: string
  marks: number
  options: QuestionOption[] | null
  correct_answer: CorrectAnswer
  multiple_select: boolean
  scoring_strategy?: ScoringStrategyId | null
  scoring_params?: ScoringParams | null
  image_url?: string | null
}

export interface ExamTemplate {
  id: string
  source_exam_id: string | null
  title: string
  subject: string | null
  created_by: string | null
  questions: TemplateQuestion[]
  created_at: string
}

export interface ExamResultLink {
  id: string
  exam_id: string
  classroom_id: string
  assessment_id: string | null
  linked_by: string | null
  created_at: string
}

// ── Exam lifecycle ───────────────────────────────────────────

/**
 * Where an exam sits in its lifecycle. The first three phases all live in the
 * Active section; only 'published' moves it to Closed.
 *   scheduled — before start_at: students cannot attempt yet
 *   open      — students can attempt
 *   grading   — the attempt window is over (past due/end): no more attempts,
 *               teachers are grading. Still Active.
 *   published — results are out and the exam is closed.
 */
export type ExamPhase = 'scheduled' | 'open' | 'grading' | 'published'

export const EXAM_PHASE_META: Record<ExamPhase, { label: string; hint: string }> = {
  scheduled: { label: 'Not open yet', hint: 'Opens later — students cannot attempt yet' },
  open: { label: 'Open to attempt', hint: 'Students can attempt this exam now' },
  grading: { label: 'Grading', hint: 'Attempts are over — grading in progress' },
  published: { label: 'Results published', hint: 'Results are out and the exam is closed' },
}

/** Last moment a student may attempt: the earliest of due_at / end_at. */
export function attemptDeadline(exam: Pick<Exam, 'due_at' | 'end_at'>): number | null {
  const candidates: number[] = []
  if (exam.due_at) candidates.push(new Date(exam.due_at).getTime())
  if (exam.end_at) candidates.push(new Date(exam.end_at).getTime())
  return candidates.length ? Math.min(...candidates) : null
}

/** Closed = results published (the only way an exam closes now). */
export function isExamClosed(exam: Pick<Exam, 'results_published' | 'is_closed'>): boolean {
  return exam.results_published || exam.is_closed
}

export function examPhase(
  exam: Pick<Exam, 'results_published' | 'is_closed' | 'start_at' | 'due_at' | 'end_at'>,
  now: number = Date.now(),
): ExamPhase {
  if (isExamClosed(exam)) return 'published'
  if (exam.start_at && now < new Date(exam.start_at).getTime()) return 'scheduled'
  const deadline = attemptDeadline(exam)
  if (deadline != null && now > deadline) return 'grading'
  return 'open'
}

/** An immediate-results exam whose preset auto-close moment has passed. */
export function isAutoCloseDue(
  exam: Pick<Exam, 'results_published' | 'is_closed' | 'immediate_results' | 'auto_close_at'>,
  now: number = Date.now(),
): boolean {
  if (isExamClosed(exam) || !exam.immediate_results || !exam.auto_close_at) return false
  return now >= new Date(exam.auto_close_at).getTime()
}

/**
 * Whether a student may see their result/review for this exam: either the
 * teacher published results, or it is an immediate-results exam and their own
 * submission has been graded. Mirrors student_can_review_exam() in SQL.
 */
export function canReviewExam(
  exam: Pick<Exam, 'results_published' | 'immediate_results'>,
  submission: Pick<ExamSubmission, 'status' | 'is_absent'> | null,
): boolean {
  if (exam.results_published) return true
  return exam.immediate_results && submission?.status === 'graded' && !submission.is_absent
}

/** True when every question is auto-graded, so results can publish instantly. */
export function isFullyAutoGraded(questions: Pick<ExamQuestion, 'type'>[]): boolean {
  return questions.length > 0 && questions.every(q => q.type !== 'objective' && q.type !== 'subjective')
}

// ── List/summary types ───────────────────────────────────────

/** An exam in a teacher's Active/Closed lists, with grading progress. */
export interface ExamTeacherSummary extends Exam {
  isOwner: boolean
  /** Number of distinct participant (audience) students. */
  audienceCount: number
  gradedCount: number
  /** Closed = results published; the exam sits in the Closed section. */
  closed: boolean
  /** Lifecycle phase, used to segment the Active list. */
  phase: ExamPhase
}

/** An exam in a student's Active/Closed lists, with their submission. */
export interface ExamStudentSummary extends Exam {
  submission: ExamSubmission | null
  phase: ExamPhase
  /** This student may open the review page (published, or immediate result). */
  canReview: boolean
}

/** A row in the teacher grading queue: one audience student + their submission. */
export interface GradingQueueRow {
  student: UserProfile
  submission: ExamSubmission | null
}

/** Everything a student needs to review a published exam. */
export interface ExamReview {
  exam: Exam
  questions: ExamQuestion[]
  submission: ExamSubmission | null
  answers: ExamAnswer[]
  /** False when results aren't out for this student yet (questions omitted). */
  canReview: boolean
}

// ============================================================
// Data-access layer (Round 3)
// ============================================================

// ── Exam CRUD ────────────────────────────────────────────────

export interface CreateExamInput {
  title: string
  description?: string | null
  subject?: string | null
  grade?: number | null
  duration_minutes?: number | null
  start_at?: string | null
  end_at?: string | null
  due_at?: string | null
  exam_mode?: ExamMode
  immediate_results?: boolean
  auto_close_at?: string | null
  edu_points_per_mark?: number
}

/**
 * Create an exam (and optional participants) via the server route, which runs
 * with the service role after verifying the caller. Done server-side so the
 * insert never depends on client-side RLS/session attachment.
 * `createdBy` is accepted for compatibility but the server uses the token's id.
 */
export async function createExam(
  input: CreateExamInput,
  createdBy?: string,
  audience?: { homeroomIds: string[]; userIds: string[] },
): Promise<Exam | null> {
  void createdBy
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) {
    console.error('createExam error: no active session')
    return null
  }
  try {
    const res = await fetch('/api/exam/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ input, audience: audience ?? null }),
    })
    const json = await res.json()
    if (!res.ok || !json.success) {
      console.error('createExam error:', json.error ?? res.status)
      return null
    }
    return json.exam as Exam
  } catch (err) {
    console.error('createExam error:', err)
    return null
  }
}

export async function fetchExamById(examId: string): Promise<Exam | null> {
  const { data, error } = await supabase.from('exams').select('*').eq('id', examId).single()
  if (error) {
    console.error('fetchExamById error:', error.message)
    return null
  }
  return data as Exam
}

export async function updateExam(
  examId: string,
  updates: Partial<CreateExamInput>,
): Promise<boolean> {
  const { error } = await supabase.from('exams').update({ ...updates }).eq('id', examId)
  if (error) {
    console.error('updateExam error:', error.message)
    return false
  }
  return true
}

/** Count an exam's participants (audience rows + any submissions). */
export async function countParticipants(examId: string): Promise<number> {
  const [{ count: audienceCount }, { count: submissionCount }] = await Promise.all([
    supabase.from('exam_audiences').select('*', { count: 'exact', head: true }).eq('exam_id', examId),
    supabase.from('exam_submissions').select('*', { count: 'exact', head: true }).eq('exam_id', examId),
  ])
  return (audienceCount ?? 0) + (submissionCount ?? 0)
}

/**
 * Delete an exam — only permitted when it has zero participants (no audience
 * rows and no submissions). Returns an error message when blocked.
 */
export async function deleteExam(examId: string): Promise<{ success: boolean; error?: string }> {
  const participants = await countParticipants(examId)
  if (participants > 0) {
    return { success: false, error: 'Remove all participants before deleting this exam.' }
  }
  const { error } = await supabase.from('exams').delete().eq('id', examId)
  if (error) {
    console.error('deleteExam error:', error.message)
    return { success: false, error: error.message }
  }
  return { success: true }
}

/**
 * Mark every participant who never handed in as absent, so the exam's grading
 * can be finalised. Runs as part of closing an exam.
 */
async function markNonSubmittersAbsent(examId: string): Promise<void> {
  // Mark unattempted participants absent so the exam can be finalised.
  const students = await resolveAudienceStudents(examId)
  const { data: subs } = await supabase
    .from('exam_submissions')
    .select('student_id, status, is_absent')
    .eq('exam_id', examId)
  const done = new Set(
    (subs ?? [])
      .filter(s => s.is_absent || s.status === 'submitted' || s.status === 'graded')
      .map(s => s.student_id as string),
  )
  const absentees = students.filter(s => !done.has(s.id))
  if (absentees.length > 0) {
    await supabase.from('exam_submissions').upsert(
      absentees.map(s => ({ exam_id: examId, student_id: s.id, is_absent: true, status: 'graded' as const })),
      { onConflict: 'exam_id,student_id' },
    )
  }
}

/** Recompute and persist exams.total_marks from its questions. */
async function recomputeTotalMarks(examId: string): Promise<void> {
  const { data } = await supabase.from('exam_questions').select('marks').eq('exam_id', examId)
  const total = (data ?? []).reduce((sum, q) => sum + Number(q.marks ?? 0), 0)
  await supabase.from('exams').update({ total_marks: total }).eq('id', examId)
}

// ── Questions ────────────────────────────────────────────────

export async function fetchQuestions(examId: string): Promise<ExamQuestion[]> {
  const { data, error } = await supabase
    .from('exam_questions')
    .select('*')
    .eq('exam_id', examId)
    .order('position', { ascending: true })
  if (error) {
    console.error('fetchQuestions error:', error.message)
    return []
  }
  return (data ?? []) as ExamQuestion[]
}

export interface QuestionInput {
  type: QuestionType
  prompt: string
  marks: number
  options?: QuestionOption[] | null
  correct_answer?: CorrectAnswer
  multiple_select?: boolean
  scoring_strategy?: ScoringStrategyId | null
  scoring_params?: ScoringParams | null
  image_url?: string | null
  position?: number
}

/** Upload a question's attached figure to storage and return its public URL. */
export async function uploadExamQuestionImage(file: File, examId: string): Promise<string | null> {
  const compressed = await compressImageIfNeeded(file)
  const ext = compressed.name.split('.').pop() ?? 'png'
  const path = `exam-questions/${examId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from('classroom-files').upload(path, compressed, { cacheControl: '31536000' })
  if (error) {
    console.error('uploadExamQuestionImage error:', error.message)
    return null
  }
  const { data } = supabase.storage.from('classroom-files').getPublicUrl(path)
  return data.publicUrl
}

export async function addQuestion(examId: string, input: QuestionInput): Promise<ExamQuestion | null> {
  let position = input.position
  if (position == null) {
    const { count } = await supabase
      .from('exam_questions')
      .select('*', { count: 'exact', head: true })
      .eq('exam_id', examId)
    position = count ?? 0
  }

  const { data, error } = await supabase
    .from('exam_questions')
    .insert({
      exam_id: examId,
      position,
      type: input.type,
      prompt: input.prompt,
      marks: input.marks,
      options: input.options ?? null,
      correct_answer: input.correct_answer ?? null,
      multiple_select: input.multiple_select ?? false,
      scoring_strategy: input.scoring_strategy ?? null,
      scoring_params: input.scoring_params ?? null,
      image_url: input.image_url ?? null,
    })
    .select()
    .single()

  if (error) {
    console.error('addQuestion error:', error.message)
    return null
  }
  await recomputeTotalMarks(examId)
  return data as ExamQuestion
}

/**
 * Insert many questions at once (e.g. from an Excel import), appended after
 * whatever questions already exist. Total marks are recomputed once at the
 * end rather than per-row.
 */
export async function addQuestionsBulk(examId: string, inputs: QuestionInput[]): Promise<ExamQuestion[]> {
  if (inputs.length === 0) return []
  const { count } = await supabase
    .from('exam_questions')
    .select('*', { count: 'exact', head: true })
    .eq('exam_id', examId)
  const startPosition = count ?? 0

  const { data, error } = await supabase
    .from('exam_questions')
    .insert(inputs.map((input, i) => ({
      exam_id: examId,
      position: startPosition + i,
      type: input.type,
      prompt: input.prompt,
      marks: input.marks,
      options: input.options ?? null,
      correct_answer: input.correct_answer ?? null,
      multiple_select: input.multiple_select ?? false,
      scoring_strategy: input.scoring_strategy ?? null,
      scoring_params: input.scoring_params ?? null,
      image_url: input.image_url ?? null,
    })))
    .select()
    .order('position', { ascending: true })

  if (error) {
    console.error('addQuestionsBulk error:', error.message)
    return []
  }
  await recomputeTotalMarks(examId)
  return (data ?? []) as ExamQuestion[]
}

/**
 * Persist edits to many questions at once — used by the single "Save
 * questions" action so every in-progress edit in the builder is written in
 * one round-trip instead of a save button per question. Total marks are
 * recomputed once at the end.
 */
export async function updateQuestionsBulk(
  examId: string,
  updates: { id: string; input: Partial<QuestionInput> }[],
): Promise<boolean> {
  if (updates.length === 0) return true
  const results = await Promise.all(
    updates.map(u => supabase.from('exam_questions').update(u.input).eq('id', u.id)),
  )
  const failed = results.find(r => r.error)
  if (failed?.error) {
    console.error('updateQuestionsBulk error:', failed.error.message)
    return false
  }
  await recomputeTotalMarks(examId)
  return true
}

export async function deleteQuestion(questionId: string): Promise<boolean> {
  const { data: existing } = await supabase
    .from('exam_questions')
    .select('exam_id')
    .eq('id', questionId)
    .single()
  const { error } = await supabase.from('exam_questions').delete().eq('id', questionId)
  if (error) {
    console.error('deleteQuestion error:', error.message)
    return false
  }
  if (existing?.exam_id) await recomputeTotalMarks(existing.exam_id as string)
  return true
}

/**
 * Persist a new order; orderedIds must be the full set of question ids.
 * Applied by a single RPC so a 40-question paper is one round trip, not 40.
 */
export async function reorderQuestions(examId: string, orderedIds: string[]): Promise<boolean> {
  if (orderedIds.length === 0) return true
  const { error } = await supabase.rpc('reorder_exam_questions', {
    p_exam_id: examId,
    p_ids: orderedIds,
  })
  if (error) {
    console.error('reorderQuestions error:', error.message)
    return false
  }
  return true
}

// ── Audience ─────────────────────────────────────────────────

export async function fetchAudience(examId: string): Promise<ExamAudience[]> {
  const { data, error } = await supabase.from('exam_audiences').select('*').eq('exam_id', examId)
  if (error) {
    console.error('fetchAudience error:', error.message)
    return []
  }
  return (data ?? []) as ExamAudience[]
}

/** Replace an exam's audience with the given homerooms and individual students. */
export async function setExamAudience(
  examId: string,
  target: { homeroomIds: string[]; userIds: string[] },
): Promise<boolean> {
  const { error: delErr } = await supabase.from('exam_audiences').delete().eq('exam_id', examId)
  if (delErr) {
    console.error('setExamAudience delete error:', delErr.message)
    return false
  }
  const rows = [
    ...target.homeroomIds.map(homeroom_id => ({ exam_id: examId, homeroom_id })),
    ...target.userIds.map(user_id => ({ exam_id: examId, user_id })),
  ]
  if (rows.length === 0) return true
  const { error } = await supabase.from('exam_audiences').insert(rows)
  if (error) {
    console.error('setExamAudience insert error:', error.message)
    return false
  }
  return true
}

/**
 * Expand many exams' audiences at once, deduped per exam.
 *
 * Resolving one exam at a time costs three round trips each, which turns a
 * teacher's exam list into a query storm. This resolves the whole list in
 * three queries total and stitches the rosters back onto their exams in
 * memory. Every exam id passed in gets an entry, empty audience included.
 */
async function resolveAudienceStudentsBulk(examIds: string[]): Promise<Map<string, UserProfile[]>> {
  const byExam = new Map<string, UserProfile[]>()
  for (const id of examIds) byExam.set(id, [])
  if (examIds.length === 0) return byExam

  const { data: audienceRows } = await supabase
    .from('exam_audiences')
    .select('exam_id, homeroom_id, user_id')
    .in('exam_id', examIds)

  const rows = (audienceRows ?? []) as Pick<ExamAudience, 'exam_id' | 'homeroom_id' | 'user_id'>[]
  const homeroomIds = [...new Set(rows.map(r => r.homeroom_id).filter((v): v is string => !!v))]
  const userIds = [...new Set(rows.map(r => r.user_id).filter((v): v is string => !!v))]

  const [memberRes, profileRes] = await Promise.all([
    homeroomIds.length > 0
      ? supabase
          .from('homeroom_members')
          .select('homeroom_id, student:profiles!homeroom_members_student_id_fkey(id, full_name, avatar_url, ...profile_emails(email), role)')
          .in('homeroom_id', homeroomIds)
      : Promise.resolve({ data: [] }),
    userIds.length > 0
      ? supabase.from('profiles').select('id, full_name, avatar_url, ...profile_emails(email), role').in('id', userIds)
      : Promise.resolve({ data: [] }),
  ])

  const studentsByHomeroom = new Map<string, UserProfile[]>()
  for (const row of (memberRes.data ?? []) as { homeroom_id: string; student: UserProfile | UserProfile[] | null }[]) {
    const s = (Array.isArray(row.student) ? row.student[0] : row.student) as UserProfile | undefined
    if (!s) continue
    const list = studentsByHomeroom.get(row.homeroom_id)
    if (list) list.push(s)
    else studentsByHomeroom.set(row.homeroom_id, [s])
  }
  const profileById = new Map(((profileRes.data ?? []) as UserProfile[]).map(p => [p.id, p]))

  // A student reachable by both a homeroom and by name must count once.
  const seenByExam = new Map<string, Map<string, UserProfile>>()
  for (const id of examIds) seenByExam.set(id, new Map())
  for (const row of rows) {
    const seen = seenByExam.get(row.exam_id)
    if (!seen) continue
    if (row.homeroom_id) {
      for (const s of studentsByHomeroom.get(row.homeroom_id) ?? []) seen.set(s.id, s)
    } else if (row.user_id) {
      const p = profileById.get(row.user_id)
      if (p) seen.set(p.id, p)
    }
  }
  for (const [examId, seen] of seenByExam) byExam.set(examId, [...seen.values()])

  return byExam
}

/** Expand an exam's audience (homerooms + individuals) into a deduped student list. */
export async function resolveAudienceStudents(examId: string): Promise<UserProfile[]> {
  return (await resolveAudienceStudentsBulk([examId])).get(examId) ?? []
}

// ── Profile lookups (for audience / grader editors) ──────────

export async function fetchProfilesByIds(ids: string[]): Promise<UserProfile[]> {
  if (ids.length === 0) return []
  const { data, error } = await supabase.from('profiles').select(PROFILE_COLUMNS).in('id', ids)
  if (error) {
    console.error('fetchProfilesByIds error:', error.message)
    return []
  }
  return (data ?? []) as UserProfile[]
}

/** Smart search for students by name or email (for audience pickers). */
export async function searchStudents(query: string, limit = 20): Promise<UserProfile[]> {
  // The needle is interpolated into a PostgREST `or()` filter string, so strip
  // that grammar's structural characters (`,` `(` `)` `"` `\`) along with the
  // LIKE wildcards — otherwise a crafted query escapes the filter it sits in.
  const q = query.trim().replace(/[,()"\\%_*]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!q) return []
  const { data, error } = await profileDirectory()
    .select(DIRECTORY_COLUMNS)
    .eq('role', 'student')
    .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
    .order('full_name', { ascending: true })
    .limit(limit)
  if (error) {
    console.error('searchStudents error:', error.message)
    return []
  }
  return (data ?? []) as UserProfile[]
}

/** Look up a single user by email, optionally restricted to certain roles. */
export async function findUserByEmail(
  email: string,
  roles?: UserRole[],
): Promise<{ user?: UserProfile; error?: string }> {
  const { data, error } = await profileDirectory()
    .select(DIRECTORY_COLUMNS)
    .eq('email', email.trim().toLowerCase())
    .maybeSingle()

  if (error) return { error: error.message }
  if (!data) return { error: 'No user found with that email' }
  if (roles && !roles.includes((data as UserProfile).role)) {
    return { error: `That user is not a ${roles.join(' / ')}` }
  }
  return { user: data as UserProfile }
}

// ── Graders ──────────────────────────────────────────────────

export async function fetchGraders(examId: string): Promise<ExamGrader[]> {
  const { data, error } = await supabase
    .from('exam_graders')
    .select('*, teacher:profiles!exam_graders_teacher_id_fkey(id, full_name, avatar_url, ...profile_emails(email))')
    .eq('exam_id', examId)
  if (error) {
    console.error('fetchGraders error:', error.message)
    return []
  }
  return (data ?? []).map(g => ({
    ...g,
    teacher: Array.isArray(g.teacher) ? g.teacher[0] : g.teacher,
  })) as ExamGrader[]
}

export async function addGrader(examId: string, teacherId: string, addedBy: string): Promise<boolean> {
  const { error } = await supabase
    .from('exam_graders')
    .insert({ exam_id: examId, teacher_id: teacherId, added_by: addedBy })
  if (error) {
    console.error('addGrader error:', error.message)
    return false
  }
  return true
}

export async function removeGrader(examId: string, teacherId: string): Promise<boolean> {
  const { error } = await supabase
    .from('exam_graders')
    .delete()
    .eq('exam_id', examId)
    .eq('teacher_id', teacherId)
  if (error) {
    console.error('removeGrader error:', error.message)
    return false
  }
  return true
}

// ── Exam lists ───────────────────────────────────────────────

/**
 * Closed = results published. Everything before that (scheduled, open,
 * past-due-but-grading) stays in the Active list, segmented by phase.
 */
async function summariseTeacherExams(exams: Exam[], ownerId: string): Promise<ExamTeacherSummary[]> {
  if (exams.length === 0) return []
  const examIds = exams.map(e => e.id)

  // Two batched round trips for the whole list rather than four per exam.
  const [audienceByExam, { data: subs }] = await Promise.all([
    resolveAudienceStudentsBulk(examIds),
    supabase
      .from('exam_submissions')
      .select('exam_id, student_id, status, is_absent')
      .in('exam_id', examIds),
  ])

  const doneByExam = new Map<string, Set<string>>()
  for (const s of (subs ?? []) as Pick<ExamSubmission, 'exam_id' | 'student_id' | 'status' | 'is_absent'>[]) {
    if (s.status !== 'graded' && !s.is_absent) continue
    const set = doneByExam.get(s.exam_id)
    if (set) set.add(s.student_id)
    else doneByExam.set(s.exam_id, new Set([s.student_id]))
  }

  return exams.map(exam => {
    const audienceIds = new Set((audienceByExam.get(exam.id) ?? []).map(s => s.id))
    let gradedCount = 0
    for (const id of doneByExam.get(exam.id) ?? []) {
      if (audienceIds.has(id)) gradedCount++
    }
    return {
      ...exam,
      isOwner: exam.created_by === ownerId,
      audienceCount: audienceIds.size,
      gradedCount,
      closed: isExamClosed(exam),
      phase: examPhase(exam),
    }
  })
}

/**
 * Exams a staff member can manage, split into Active / Closed.
 *   - teacher:     exams they own or grade
 *   - coordinator: the above + exams created by members of their team(s)
 *   - principal / admin: every exam
 * Mirrors the can_manage_exam() RLS rule so the list matches what they can open.
 */
export async function fetchExamsForTeacher(
  userId: string,
  role: UserRole = 'teacher',
): Promise<{ active: ExamTeacherSummary[]; closed: ExamTeacherSummary[] }> {
  const byId = new Map<string, Exam>()

  if (role === 'admin' || role === 'principal') {
    // RLS lets them read every exam.
    const { data } = await supabase.from('exams').select('*')
    for (const e of (data ?? []) as Exam[]) byId.set(e.id, e)
  } else {
    // Owned exams, grader assignments and (for a coordinator) the team roster
    // are independent lookups — run them together rather than in a chain.
    const [{ data: owned }, { data: graderRows }, creatorIds] = await Promise.all([
      supabase.from('exams').select('*').eq('created_by', userId),
      supabase.from('exam_graders').select('exam_id').eq('teacher_id', userId),
      role === 'coordinator' ? fetchCoordinatorTeamMemberIds(userId) : Promise.resolve<string[]>([]),
    ])
    for (const e of (owned ?? []) as Exam[]) byId.set(e.id, e)

    const graderIds = (graderRows ?? []).map(r => r.exam_id as string)
    const [graderExams, teamExams] = await Promise.all([
      graderIds.length > 0
        ? supabase.from('exams').select('*').in('id', graderIds)
        : Promise.resolve({ data: [] }),
      creatorIds.length > 0
        ? supabase.from('exams').select('*').in('created_by', creatorIds)
        : Promise.resolve({ data: [] }),
    ])
    for (const e of (graderExams.data ?? []) as Exam[]) byId.set(e.id, e)
    for (const e of (teamExams.data ?? []) as Exam[]) byId.set(e.id, e)
  }

  // Apply any due auto-closures before summarising, so an immediate-results
  // exam past its auto_close_at shows up (and behaves) as closed.
  const exams = await Promise.all([...byId.values()].map(reconcileExamClosure))
  const summaries = await summariseTeacherExams(exams, userId)
  summaries.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))

  return {
    active: summaries.filter(s => !s.closed),
    closed: summaries.filter(s => s.closed),
  }
}

/** Ids of every member of the teams where `coordinatorId` is a coordinator. */
async function fetchCoordinatorTeamMemberIds(coordinatorId: string): Promise<string[]> {
  const { data: teamRows } = await supabase.from('team_coordinators').select('team_id').eq('user_id', coordinatorId)
  const teamIds = [...new Set((teamRows ?? []).map(t => t.team_id as string))]
  if (teamIds.length === 0) return []
  const { data: members } = await supabase
    .from('team_members')
    .select('user_id')
    .in('team_id', teamIds)
  return [...new Set((members ?? []).map(m => m.user_id as string))]
}

/** Exams a student is in the audience for, split into Active / Closed. */
export async function fetchExamsForStudent(
  userId: string,
): Promise<{ active: ExamStudentSummary[]; closed: ExamStudentSummary[] }> {
  // RLS limits a student to exams in their audience.
  const { data: exams } = await supabase
    .from('exams')
    .select('*')
    .order('created_at', { ascending: false })

  const { data: subs } = await supabase
    .from('exam_submissions')
    .select('*')
    .eq('student_id', userId)
  const subByExam = new Map<string, ExamSubmission>()
  for (const s of (subs ?? []) as ExamSubmission[]) subByExam.set(s.exam_id, s)

  const summaries: ExamStudentSummary[] = ((exams ?? []) as Exam[]).map(e => {
    const submission = subByExam.get(e.id) ?? null
    return {
      ...e,
      submission,
      phase: examPhase(e),
      canReview: canReviewExam(e, submission),
    }
  })

  // A student's Closed list = exams that are over for them: results out
  // (exam-wide or their own immediate result), or the exam has closed.
  const done = (s: ExamStudentSummary) => s.canReview || isExamClosed(s) || isAutoCloseDue(s)

  return {
    active: summaries.filter(s => !done(s)),
    closed: summaries.filter(done),
  }
}

// ── School work calendar ─────────────────────────────────────

/** An online exam or quiz as the student's school work calendar shows it. */
export interface CalendarExam {
  id: string
  title: string
  subject: string | null
  /** The moment it is due — the attempt deadline, else when it opens — which
   *  puts it on its day. Null for an exam with no dates at all, listed under
   *  "No due date" instead. */
  dueAt: string | null
  startAt: string | null
  durationMinutes: number | null
  phase: ExamPhase
  /** Handed in. An exam is done only when the student finishes it; unlike
   *  homework, there is no ticking it off by hand. */
  done: boolean
  /** The deadline passed (or results came out) with nothing handed in. */
  missed: boolean
  /** Where a tap goes: straight into the attempt while it can be taken, the
   *  exam's own page once it is handed in or over. */
  href: string
}

export function calendarExamOf(e: ExamStudentSummary): CalendarExam {
  const deadline = attemptDeadline(e)
  const done = !!e.submission?.submitted_at && !e.submission.is_absent
  const over = e.phase === 'grading' || e.phase === 'published'
  return {
    id: e.id,
    title: e.title,
    subject: e.subject,
    dueAt: deadline != null ? new Date(deadline).toISOString() : e.start_at,
    startAt: e.start_at,
    durationMinutes: e.duration_minutes,
    phase: e.phase,
    done,
    missed: !done && over,
    href: done || over ? `/more/exam/${e.id}` : `/more/exam/${e.id}/take`,
  }
}

/** Every exam in the student's audience, for the school work calendars. */
export async function fetchStudentCalendarExams(userId: string): Promise<CalendarExam[]> {
  const { active, closed } = await fetchExamsForStudent(userId)
  return [...active, ...closed].map(calendarExamOf)
}

// ── Student attempt ──────────────────────────────────────────

/** Student-safe questions (no correct_answer) for taking the exam. */
export async function fetchQuestionsForStudent(examId: string): Promise<StudentExamQuestion[]> {
  const { data, error } = await supabase.rpc('get_exam_questions_for_student', { p_exam_id: examId })
  if (error) {
    console.error('fetchQuestionsForStudent error:', error.message)
    return []
  }
  return (data ?? []) as StudentExamQuestion[]
}

/** Create or resume the student's submission, marking it in progress. */
export async function startAttempt(examId: string, studentId: string): Promise<ExamSubmission | null> {
  const { data: existing } = await supabase
    .from('exam_submissions')
    .select('*')
    .eq('exam_id', examId)
    .eq('student_id', studentId)
    .maybeSingle()

  if (existing) {
    if (existing.status === 'not_started') {
      const { data } = await supabase
        .from('exam_submissions')
        .update({ status: 'in_progress', started_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .single()
      return (data ?? existing) as ExamSubmission
    }
    return existing as ExamSubmission
  }

  const { data, error } = await supabase
    .from('exam_submissions')
    .insert({
      exam_id: examId,
      student_id: studentId,
      status: 'in_progress',
      started_at: new Date().toISOString(),
    })
    .select()
    .single()
  if (error) {
    console.error('startAttempt error:', error.message)
    return null
  }
  return data as ExamSubmission
}

/** Fetch the answers for a submission (own submission via RLS, or as a manager). */
export async function fetchAnswers(submissionId: string): Promise<ExamAnswer[]> {
  const { data, error } = await supabase
    .from('exam_answers')
    .select('*')
    .eq('submission_id', submissionId)
  if (error) {
    console.error('fetchAnswers error:', error.message)
    return []
  }
  return (data ?? []) as ExamAnswer[]
}

/** Autosave a single answer (does not touch grading fields). */
export async function saveAnswer(
  submissionId: string,
  questionId: string,
  response: AnswerResponse,
): Promise<boolean> {
  const { error } = await supabase
    .from('exam_answers')
    .upsert(
      { submission_id: submissionId, question_id: questionId, response },
      { onConflict: 'submission_id,question_id' },
    )
  if (error) {
    console.error('saveAnswer error:', error.message)
    return false
  }
  return true
}

/**
 * Submit an exam. Auto-grading (which needs the correct answers students
 * cannot read) runs server-side in /api/exam/submit using the service role.
 */
/** What the submit route reports back once a hand-in has been auto-graded. */
export interface SubmitExamResult {
  success: boolean
  error?: string
  /** The exam auto-published this student's result — show it straight away. */
  immediateResults?: boolean
  totalScore?: number
  maxScore?: number
}

export async function submitExam(submissionId: string): Promise<SubmitExamResult> {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) return { success: false, error: 'Not authenticated' }

  try {
    const res = await fetch('/api/exam/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ submissionId }),
    })
    const json = await res.json()
    if (!res.ok || !json.success) {
      return { success: false, error: json.error ?? 'Submission failed' }
    }
    return {
      success: true,
      immediateResults: !!json.immediateResults,
      totalScore: json.totalScore,
      maxScore: json.maxScore,
    }
  } catch (err) {
    console.error('submitExam error:', err)
    return { success: false, error: 'Network error' }
  }
}

// ── Grading ──────────────────────────────────────────────────

/** Fetch a single student's submission for an exam (manager or owner via RLS). */
export async function fetchSubmissionForStudent(
  examId: string,
  studentId: string,
): Promise<ExamSubmission | null> {
  const { data } = await supabase
    .from('exam_submissions')
    .select('*')
    .eq('exam_id', examId)
    .eq('student_id', studentId)
    .maybeSingle()
  return (data ?? null) as ExamSubmission | null
}

/** Every audience student paired with their submission (if any). */
export async function fetchGradingQueue(examId: string): Promise<GradingQueueRow[]> {
  const [students, { data: subs }] = await Promise.all([
    resolveAudienceStudents(examId),
    supabase.from('exam_submissions').select('*').eq('exam_id', examId),
  ])
  const subByStudent = new Map<string, ExamSubmission>()
  for (const s of (subs ?? []) as ExamSubmission[]) subByStudent.set(s.student_id, s)

  return students
    .map((student): GradingQueueRow => ({ student, submission: subByStudent.get(student.id) ?? null }))
    .sort((a, b) => (a.student.full_name || '').localeCompare(b.student.full_name || ''))
}

/** Per-exam grading progress for an exam currently under grading. */
export interface GraderExamProgress {
  examId: string
  title: string
  /** Submissions already graded. */
  gradedCount: number
  /** Submissions handed in but not yet graded. */
  toGradeCount: number
}

/**
 * For every exam the given user is a grader on that is currently UNDER GRADING
 * (closed for attempts but results not yet published), returns how many
 * submissions are graded vs still awaiting grading. Exams with no submissions
 * either way are omitted. Used by the home-page grading card.
 */
export async function fetchGraderGradingQueues(userId: string): Promise<GraderExamProgress[]> {
  const { data: graderRows } = await supabase
    .from('exam_graders')
    .select('exam_id')
    .eq('teacher_id', userId)
  const graderIds = [...new Set((graderRows ?? []).map(r => r.exam_id as string))]
  if (graderIds.length === 0) return []

  // Only the columns examPhase() and the progress summary below actually use —
  // full exam rows (description, settings, etc.) aren't needed here.
  const { data: exams } = await supabase
    .from('exams')
    .select('id, title, results_published, is_closed, start_at, due_at, end_at')
    .in('id', graderIds)
  const underGrading = ((exams ?? []) as Exam[]).filter(e => examPhase(e) === 'grading')
  if (underGrading.length === 0) return []

  // One batched audience + submission read for every exam under grading,
  // rather than building a full grading queue per exam.
  const underGradingIds = underGrading.map(e => e.id)
  const [audienceByExam, { data: subs }] = await Promise.all([
    resolveAudienceStudentsBulk(underGradingIds),
    supabase
      .from('exam_submissions')
      .select('exam_id, student_id, status')
      .in('exam_id', underGradingIds),
  ])

  const statusByExam = new Map<string, Map<string, SubmissionStatus>>()
  for (const s of (subs ?? []) as Pick<ExamSubmission, 'exam_id' | 'student_id' | 'status'>[]) {
    const m = statusByExam.get(s.exam_id)
    if (m) m.set(s.student_id, s.status)
    else statusByExam.set(s.exam_id, new Map([[s.student_id, s.status]]))
  }

  const results = underGrading.map((e): GraderExamProgress => {
    const byStudent = statusByExam.get(e.id)
    let gradedCount = 0
    let toGradeCount = 0
    for (const student of audienceByExam.get(e.id) ?? []) {
      const status = byStudent?.get(student.id)
      if (status === 'graded') gradedCount++
      else if (status === 'submitted') toGradeCount++
    }
    return { examId: e.id, title: e.title, gradedCount, toGradeCount }
  })
  return results
    .filter(r => r.gradedCount + r.toGradeCount > 0)
    .sort((a, b) => b.toGradeCount - a.toGradeCount)
}

/** Grade a single answer (upserts so blank manual answers can be marked). */
export async function gradeAnswer(
  submissionId: string,
  questionId: string,
  marks: number,
  remark: string | null,
  gradedBy: string,
): Promise<boolean> {
  const { error } = await supabase
    .from('exam_answers')
    .upsert(
      {
        submission_id: submissionId,
        question_id: questionId,
        awarded_marks: marks,
        remark: remark,
        graded_by: gradedBy,
      },
      { onConflict: 'submission_id,question_id' },
    )
  if (error) {
    console.error('gradeAnswer error:', error.message)
    return false
  }
  return true
}

/** Recompute scores and set status to 'graded' once all manual answers are marked. */
export async function finalizeSubmission(submissionId: string, gradedBy: string): Promise<boolean> {
  const { data: sub } = await supabase
    .from('exam_submissions')
    .select('exam_id')
    .eq('id', submissionId)
    .single()
  if (!sub?.exam_id) return false

  const [{ data: questions }, { data: answers }] = await Promise.all([
    supabase.from('exam_questions').select('id, type, marks').eq('exam_id', sub.exam_id),
    supabase.from('exam_answers').select('question_id, awarded_marks').eq('submission_id', submissionId),
  ])

  const qs = (questions ?? []) as Pick<ExamQuestion, 'id' | 'type' | 'marks'>[]
  const as = (answers ?? []) as Pick<ExamAnswer, 'question_id' | 'awarded_marks'>[]
  const scores = computeSubmissionScores(qs, as)
  const done = allManualGraded(qs, as)

  const { error } = await supabase
    .from('exam_submissions')
    .update({
      auto_score: scores.autoScore,
      manual_score: scores.manualScore,
      total_score: scores.totalScore,
      max_score: scores.maxScore,
      graded_by: gradedBy,
      graded_at: new Date().toISOString(),
      status: done ? 'graded' : 'submitted',
    })
    .eq('id', submissionId)
  if (error) {
    console.error('finalizeSubmission error:', error.message)
    return false
  }
  return true
}

/**
 * Publish results — which is also how an exam closes. Every participant who
 * never handed in is marked absent, then the exam is flagged published +
 * closed so it moves to the Closed section and grading/editing lock.
 * There is no manual close (or reopen) any more.
 */
export async function publishResults(examId: string): Promise<boolean> {
  await markNonSubmittersAbsent(examId)
  const { error } = await supabase
    .from('exams')
    .update({ results_published: true, is_closed: true, closed_at: new Date().toISOString() })
    .eq('id', examId)
  if (error) {
    console.error('publishResults error:', error.message)
    return false
  }
  return true
}

/**
 * Close an immediate-results exam once its preset auto_close_at has passed:
 * results are already visible per-student, so this publishes them exam-wide
 * and moves the exam to Closed. A no-op for every other exam.
 *
 * Called from the staff-facing loaders (only a manager may update an exam),
 * so the closure lands the first time a teacher opens the app after the
 * preset moment. Returns the exam, refreshed when it changed.
 */
export async function reconcileExamClosure(exam: Exam): Promise<Exam> {
  if (!isAutoCloseDue(exam)) return exam
  const ok = await publishResults(exam.id)
  if (!ok) return exam
  return (await fetchExamById(exam.id)) ?? exam
}

/** Mark a no-show absent so the exam can still reach Closed. */
export async function markAbsent(examId: string, studentId: string): Promise<boolean> {
  const { error } = await supabase
    .from('exam_submissions')
    .upsert(
      { exam_id: examId, student_id: studentId, is_absent: true, status: 'graded' },
      { onConflict: 'exam_id,student_id' },
    )
  if (error) {
    console.error('markAbsent error:', error.message)
    return false
  }
  return true
}

// ── Student review ───────────────────────────────────────────

/**
 * Full review for a student: questions, their answers, remarks. Available once
 * results are published, or — on an immediate-results exam — as soon as this
 * student's own submission is graded (mirrors student_can_review_exam()).
 */
export async function fetchStudentReview(examId: string, studentId: string): Promise<ExamReview | null> {
  // The exam and this student's submission both gate the review, so fetch
  // them together before deciding whether to load the questions.
  const [exam, { data: submissionRow }] = await Promise.all([
    fetchExamById(examId),
    supabase
      .from('exam_submissions')
      .select('*')
      .eq('exam_id', examId)
      .eq('student_id', studentId)
      .maybeSingle(),
  ])
  if (!exam) return null

  const submission = (submissionRow ?? null) as ExamSubmission | null
  if (!canReviewExam(exam, submission)) {
    return { exam, questions: [], submission, answers: [], canReview: false }
  }

  const { data: questions } = await supabase
    .from('exam_questions')
    .select('*')
    .eq('exam_id', examId)
    .order('position', { ascending: true })

  let answers: ExamAnswer[] = []
  if (submission) {
    const { data } = await supabase
      .from('exam_answers')
      .select('*')
      .eq('submission_id', submission.id)
    answers = (data ?? []) as ExamAnswer[]
  }

  return {
    exam,
    questions: (questions ?? []) as ExamQuestion[],
    submission,
    answers,
    canReview: true,
  }
}

// ── Result linking to classroom assessments ──────────────────

export interface LinkResult {
  classrooms: number
  linked: number
}

/**
 * Push graded exam totals into one or more classrooms as a new assessment.
 * Only students who are in BOTH the exam audience and the classroom get a mark.
 */
export async function linkResultsToClassrooms(
  examId: string,
  classroomIds: string[],
  linkedBy: string,
): Promise<LinkResult> {
  const exam = await fetchExamById(examId)
  if (!exam) return { classrooms: 0, linked: 0 }

  // Graded, present submissions with a score, keyed by student.
  const { data: subs } = await supabase
    .from('exam_submissions')
    .select('student_id, total_score, max_score, status, is_absent')
    .eq('exam_id', examId)
  const scoreByStudent = new Map<string, { total: number; max: number }>()
  for (const s of subs ?? []) {
    if (s.status === 'graded' && !s.is_absent && s.total_score != null) {
      scoreByStudent.set(s.student_id as string, {
        total: Number(s.total_score),
        max: Number(s.max_score ?? exam.total_marks),
      })
    }
  }

  let totalLinked = 0
  let classroomsLinked = 0

  for (const classroomId of classroomIds) {
    const members = await fetchStudentMembers(classroomId)
    const matched = members.filter(m => scoreByStudent.has(m.user_id))
    if (matched.length === 0) continue

    const assessment = await createAssessment(
      {
        classroom_id: classroomId,
        title: exam.title,
        description: exam.subject ? `Exam: ${exam.subject}` : 'Linked from exam',
        date: new Date().toISOString().split('T')[0],
        tag: 'other',
        max_marks: exam.total_marks,
      },
      linkedBy,
    )
    if (!assessment) continue

    await upsertAssessmentMarks(assessment.id, matched.map(m => {
      const score = scoreByStudent.get(m.user_id)!
      return { studentId: m.user_id, marks: score.total, maxMarks: score.max }
    }))
    totalLinked += matched.length

    await supabase.from('exam_result_links').insert({
      exam_id: examId,
      classroom_id: classroomId,
      assessment_id: assessment.id,
      linked_by: linkedBy,
    })
    classroomsLinked++
  }

  return { classrooms: classroomsLinked, linked: totalLinked }
}

export async function fetchResultLinks(examId: string): Promise<ExamResultLink[]> {
  const { data } = await supabase.from('exam_result_links').select('*').eq('exam_id', examId)
  return (data ?? []) as ExamResultLink[]
}

// ── PYQ templates ────────────────────────────────────────────

/** Snapshot an exam's questions into the reusable PYQ library. */
export async function saveAsPyq(examId: string, createdBy: string): Promise<ExamTemplate | null> {
  const exam = await fetchExamById(examId)
  if (!exam) return null
  const questions = await fetchQuestions(examId)

  const snapshot: TemplateQuestion[] = questions.map(q => ({
    type: q.type,
    prompt: q.prompt,
    marks: q.marks,
    options: q.options,
    correct_answer: q.correct_answer,
    multiple_select: q.multiple_select,
    scoring_strategy: q.scoring_strategy,
    scoring_params: q.scoring_params,
    image_url: q.image_url,
  }))

  const { data, error } = await supabase
    .from('exam_templates')
    .insert({
      source_exam_id: examId,
      title: exam.title,
      subject: exam.subject,
      created_by: createdBy,
      questions: snapshot,
    })
    .select()
    .single()

  if (error) {
    console.error('saveAsPyq error:', error.message)
    return null
  }
  return data as ExamTemplate
}

/** Whether this exam already has a snapshot saved in the PYQ library. */
export async function fetchPyqBySourceExam(examId: string): Promise<ExamTemplate | null> {
  const { data, error } = await supabase
    .from('exam_templates')
    .select('*')
    .eq('source_exam_id', examId)
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('fetchPyqBySourceExam error:', error.message)
    return null
  }
  return data as ExamTemplate | null
}

export async function fetchPyqLibrary(): Promise<ExamTemplate[]> {
  const { data, error } = await supabase
    .from('exam_templates')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) {
    console.error('fetchPyqLibrary error:', error.message)
    return []
  }
  return (data ?? []) as ExamTemplate[]
}

export async function deletePyq(templateId: string): Promise<boolean> {
  const { error } = await supabase.from('exam_templates').delete().eq('id', templateId)
  if (error) {
    console.error('deletePyq error:', error.message)
    return false
  }
  return true
}

/** Create a fresh draft exam from a PYQ template (no audience/window). */
export async function createExamFromTemplate(
  templateId: string,
  createdBy: string,
): Promise<Exam | null> {
  const { data: template } = await supabase
    .from('exam_templates')
    .select('*')
    .eq('id', templateId)
    .single()
  if (!template) return null
  const tpl = template as ExamTemplate

  const exam = await createExam({ title: tpl.title, subject: tpl.subject }, createdBy)
  if (!exam) return null

  // One insert for the whole paper — the per-question path costs a count, an
  // insert and a total-marks recompute each.
  await addQuestionsBulk(exam.id, (tpl.questions ?? []).map((q, position) => ({
    type: q.type,
    prompt: q.prompt,
    marks: q.marks,
    options: q.options,
    correct_answer: q.correct_answer,
    multiple_select: q.multiple_select,
    scoring_strategy: q.scoring_strategy ?? null,
    scoring_params: q.scoring_params ?? null,
    image_url: q.image_url ?? null,
    position,
  })))
  return exam
}
