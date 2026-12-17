import { supabase, UserProfile, UserRole } from './supabase'
import { compressImageIfNeeded } from './imageCompression'
import { fetchPublishedKeys, publicationKey } from './reportCardPublication'
import { PROFILE_COLUMNS, profileDirectory } from './profileColumns'
import { classroomTeaches, classroomTeachesFilter } from './classroomClasses'
import { fetchRollNumbers } from './studentDetails'
import type { OrderedMember } from './memberOrder'

// --- Types ---

export type ClassroomMemberRole = 'student' | 'teacher' | 'coordinator' | 'principal' | 'admin'
export type FolderType = 'coursework' | 'homework'
export type FileStatus = 'not_done' | 'partial' | 'done' | 'completed'
export type SubmissionType = 'text' | 'link' | 'file'
export type AssessmentTag = 'main' | 'other'

export interface Classroom {
  id: string
  title: string
  description: string | null
  /** The main class. Required since classroom_more_classes.sql. */
  grade: number | null
  section: string | null
  /** Classes taught besides the main one, as classKey()s ('2-B'). */
  extra_classes: string[]
  subject: string | null
  start_date: string | null
  end_date: string | null
  coordinator_id: string | null
  banner_url: string | null
  logo_url: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export interface ClassroomMember {
  id: string
  classroom_id: string
  user_id: string
  role: ClassroomMemberRole
  created_at: string
  user?: UserProfile
  /** The student's roll number, where the member list loaded it. */
  roll_no?: string | null
}

export interface ClassroomWithDetails extends Classroom {
  members: ClassroomMember[]
  coordinator?: UserProfile
  creator?: UserProfile
  member_count?: number
  /** Members who are students: what the Classrooms screens show. Counted in
   *  Postgres (supabase-migrations/classroom_student_counts.sql). */
  student_count?: number
}

export interface ClassroomFolder {
  id: string
  classroom_id: string
  type: FolderType
  title: string
  description: string | null
  due_date: string | null
  sort_order: number
  created_by: string
  created_at: string
  updated_at: string
}

export interface ClassroomFile {
  id: string
  folder_id: string
  title: string
  description: string | null
  due_date: string | null
  requires_submission: boolean
  submission_type: SubmissionType | null
  requires_check: boolean
  edu_points: number
  attachment_url: string | null
  attachment_name: string | null
  sort_order: number
  created_by: string
  created_at: string
  updated_at: string
}

export interface FileProgress {
  id: string
  file_id: string
  student_id: string
  status: FileStatus
  updated_at: string
  student?: UserProfile
}

export interface FileSubmission {
  id: string
  file_id: string
  student_id: string
  content: string
  submission_type: SubmissionType
  submitted_at: string
  updated_at: string
  student?: UserProfile
}

export interface ClassroomAssessment {
  id: string
  classroom_id: string
  title: string
  description: string | null
  date: string | null
  tag: AssessmentTag
  report_card_title: string | null
  max_marks: number
  /** An optional second maximum the marks are *displayed* against — a test
   *  marked out of 120 that a school reports out of 50. Null means the marks
   *  are only ever shown at their own scale. */
  conversion_total: number | null
  /** False for a lighter subject's assessment (Value Education, say): shown on
   *  the report card after the overall, and left out of its total, percentage
   *  and grade band (add_assessment_in_overall.sql). */
  in_overall: boolean
  /** EduPoints a student earns per mark scored, for this classroom; 0 for
   *  none (add_edu_points_from_marks.sql). */
  edu_points_per_mark: number
  created_by: string
  created_at: string
  updated_at: string
}

export interface AssessmentMark {
  id: string
  assessment_id: string
  student_id: string
  marks: number | null
  max_marks: number
  is_absent: boolean
  created_at: string
  updated_at: string
  student?: UserProfile
}

/** A named part of an assessment — "Lab" out of 20, "Examination" out of 80.
 *  An assessment either has none of these (one mark per student, as before) or
 *  has a set of them whose maximums add up to the assessment's own max. */
export interface AssessmentComponent {
  id: string
  assessment_id: string
  name: string
  max_marks: number
  /** Display order in the marksheet and on the report card. */
  position: number
  created_at: string
  updated_at: string
}

export interface AssessmentComponentMark {
  id: string
  component_id: string
  student_id: string
  marks: number | null
  is_absent: boolean
  created_at: string
  updated_at: string
}

export interface DiscussionPost {
  id: string
  classroom_id: string
  user_id: string
  content: string
  parent_id: string | null
  created_at: string
  updated_at: string
  user?: UserProfile
  replies?: DiscussionPost[]
}

// --- Helpers ---

/** Returns true if the classroom's end_date is in the past (classroom is closed). */
export function isClassroomClosed(classroom: Pick<Classroom, 'end_date'>): boolean {
  if (!classroom.end_date) return false
  const today = new Date().toISOString().split('T')[0]
  return classroom.end_date < today
}

/** Upload a classroom banner or logo image and return the public URL. */
export async function uploadClassroomImage(
  classroomId: string,
  file: File,
  kind: 'banner' | 'logo',
): Promise<string | null> {
  const compressed = await compressImageIfNeeded(file)
  const safeName = compressed.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `${classroomId}/${kind}_${Date.now()}_${safeName}`

  const { data, error } = await supabase.storage
    .from('classroom-files')
    .upload(path, compressed, { upsert: true, cacheControl: '31536000' })

  if (error) {
    console.error(`Failed to upload ${kind}:`, error.message)
    return null
  }

  const { data: { publicUrl } } = supabase.storage
    .from('classroom-files')
    .getPublicUrl(data.path)

  // Save URL to classroom row
  const { error: updateErr } = await supabase
    .from('classrooms')
    .update({ [`${kind}_url`]: publicUrl, updated_at: new Date().toISOString() })
    .eq('id', classroomId)

  if (updateErr) {
    console.error(`Failed to update classroom ${kind}_url:`, updateErr.message)
    return null
  }

  return publicUrl
}

// --- Classroom CRUD ---

export async function createClassroom(input: {
  title: string
  description?: string
  grade?: number | null
  section?: string | null
  extra_classes?: string[]
  subject?: string | null
  start_date?: string
  end_date?: string
  coordinator_id?: string
  creatorRole?: string
}, createdBy: string): Promise<Classroom | null> {
  const id = crypto.randomUUID()

  const { error } = await supabase
    .from('classrooms')
    .insert({
      id,
      title: input.title,
      description: input.description || null,
      grade: input.grade ?? null,
      section: input.section || null,
      extra_classes: input.extra_classes ?? [],
      subject: input.subject || null,
      start_date: input.start_date || null,
      end_date: input.end_date || null,
      coordinator_id: input.coordinator_id || null,
      created_by: createdBy,
    })

  if (error) {
    console.error('Failed to create classroom:', error.message, error.code)
    return null
  }

  // Add creator as member with their actual role (admin/principal/teacher)
  const creatorRole = (['admin', 'principal', 'teacher', 'coordinator'].includes(input.creatorRole || '')
    ? input.creatorRole
    : 'teacher') as ClassroomMemberRole
  await addClassroomMember(id, createdBy, creatorRole)

  // Add coordinator if specified and different from creator
  if (input.coordinator_id && input.coordinator_id !== createdBy) {
    await addClassroomMember(id, input.coordinator_id, 'coordinator')
  }

  return {
    id,
    title: input.title,
    description: input.description || null,
    grade: input.grade ?? null,
    section: input.section || null,
    extra_classes: input.extra_classes ?? [],
    subject: input.subject || null,
    start_date: input.start_date || null,
    end_date: input.end_date || null,
    coordinator_id: input.coordinator_id || null,
    banner_url: null,
    logo_url: null,
    created_by: createdBy,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export async function updateClassroom(classroomId: string, input: {
  title?: string
  description?: string | null
  grade?: number | null
  section?: string | null
  extra_classes?: string[]
  subject?: string | null
  start_date?: string | null
  end_date?: string | null
  coordinator_id?: string | null
}): Promise<boolean> {
  const { error } = await supabase
    .from('classrooms')
    .update({
      ...input,
      updated_at: new Date().toISOString(),
    })
    .eq('id', classroomId)

  if (error) {
    console.error('Failed to update classroom:', error.message)
    return false
  }
  return true
}

/**
 * Fetch classrooms for a user.
 * - includeAll: if true, returns all classrooms including closed ones (for admin manager).
 *   If false (default), only returns active classrooms (end_date is null or in the future).
 */
/**
 * Lightweight list of every classroom (id, title, subject, grade, section) for
 * admin pickers — e.g. the subject-classroom filter that bulk-adds a homeroom's
 * students into a timetable group.
 */
export async function fetchAllClassrooms(): Promise<Classroom[]> {
  const { data, error } = await supabase
    .from('classrooms')
    .select('*')
    .order('title', { ascending: true })
  if (error) {
    console.error('fetchAllClassrooms error:', error)
    return []
  }
  return (data ?? []) as Classroom[]
}

/**
 * Member and student counts per classroom, counted in Postgres.
 *
 * Deliberately an aggregate RPC rather than selecting the membership rows and
 * counting them here: classroom_members is ~10k rows across a few hundred
 * classrooms, and PostgREST caps a plain select at 1000, so the browser-side
 * tally silently reported 0 for every classroom past the cap. RLS still
 * applies (the function is SECURITY INVOKER) — see
 * supabase-migrations/classroom_member_counts_rpc.sql.
 */
async function fetchMemberCounts(classroomIds: string[]): Promise<Record<string, { members: number; students: number }>> {
  if (classroomIds.length === 0) return {}
  const { data, error } = await supabase.rpc('classroom_member_counts', {
    p_classroom_ids: classroomIds,
  })
  if (error) {
    console.error('Failed to count classroom members:', error.message)
    return {}
  }
  const counts: Record<string, { members: number; students: number }> = {}
  for (const row of (data ?? []) as { classroom_id: string; member_count: number; student_count: number }[]) {
    counts[row.classroom_id] = { members: row.member_count, students: row.student_count ?? 0 }
  }
  return counts
}

export async function fetchClassroomsForUser(
  userId: string,
  userRole: UserRole,
  includeAll = false,
  limit?: number,
  // Callers that render only title/grade/banner (e.g. the home and academics
  // dashboard grids) never display this — skip it there to avoid pulling
  // every classroom_members row for the whole school just to count them.
  withMemberCount = true,
): Promise<ClassroomWithDetails[]> {
  const today = new Date().toISOString().split('T')[0]

  // Principals and admins see all classrooms
  if (['principal', 'admin'].includes(userRole)) {
    let query = supabase
      .from('classrooms')
      .select('*')
      .order('created_at', { ascending: false })

    if (!includeAll) {
      query = query.or(`end_date.is.null,end_date.gte.${today}`)
    }
    if (limit) query = query.limit(limit)

    const { data, error } = await query

    if (error) {
      console.error('Failed to fetch classrooms:', error.message)
      return []
    }

    // Skip member-count query when a preview limit is set (saves a full-table scan)
    if (limit || !withMemberCount) {
      return (data ?? []).map((c: Classroom) => ({ ...c, members: [], member_count: 0, student_count: 0 }))
    }

    const countMap = await fetchMemberCounts((data ?? []).map((c: Classroom) => c.id))

    return (data ?? []).map((c: Classroom) => ({
      ...c,
      members: [],
      member_count: countMap[c.id]?.members ?? 0,
      student_count: countMap[c.id]?.students ?? 0,
    }))
  }

  // Others see only classrooms they're members of
  const { data: memberships, error: memErr } = await supabase
    .from('classroom_members')
    .select('classroom_id')
    .eq('user_id', userId)

  if (memErr || !memberships || memberships.length === 0) {
    return []
  }

  const classroomIds = memberships.map((m: { classroom_id: string }) => m.classroom_id)

  let query = supabase
    .from('classrooms')
    .select('*')
    .in('id', classroomIds)
    .order('created_at', { ascending: false })

  if (!includeAll) {
    query = query.or(`end_date.is.null,end_date.gte.${today}`)
  }
  if (limit) query = query.limit(limit)

  const { data, error } = await query

  if (error) {
    console.error('Failed to fetch classrooms:', error.message)
    return []
  }

  if (limit || !withMemberCount) {
    return (data ?? []).map((c: Classroom) => ({ ...c, members: [], member_count: 0, student_count: 0 }))
  }

  // Member counts only for the returned classroom IDs
  const countMap = await fetchMemberCounts((data ?? []).map((c: Classroom) => c.id))

  return (data ?? []).map((c: Classroom) => ({
    ...c,
    members: [],
    member_count: countMap[c.id]?.members ?? 0,
    student_count: countMap[c.id]?.students ?? 0,
  }))
}

export async function fetchClassroomById(classroomId: string): Promise<ClassroomWithDetails | null> {
  // Fetch classroom metadata, member list and counts in parallel
  const [{ data, error }, { data: members }, counts] = await Promise.all([
    supabase.from('classrooms').select('*').eq('id', classroomId).single(),
    supabase.from('classroom_members').select('*').eq('classroom_id', classroomId),
    fetchMemberCounts([classroomId]),
  ])

  if (error || !data) {
    console.error('Failed to fetch classroom:', error?.message)
    return null
  }

  const memberUserIds = (members ?? []).map((m: ClassroomMember) => m.user_id)
  const studentIds = (members ?? [])
    .filter((m: ClassroomMember) => m.role === 'student')
    .map((m: ClassroomMember) => m.user_id)
  let profiles: UserProfile[] = []
  let rollNos: Record<string, string> = {}
  if (memberUserIds.length > 0) {
    const [{ data: profilesData }, rolls] = await Promise.all([
      supabase.from('profiles').select(PROFILE_COLUMNS).in('id', memberUserIds),
      fetchRollNumbers(studentIds),
    ])
    profiles = (profilesData ?? []) as UserProfile[]
    rollNos = rolls
  }

  const profileMap = new Map(profiles.map((p) => [p.id, p]))

  const enrichedMembers = (members ?? []).map((m: ClassroomMember) => ({
    ...m,
    user: profileMap.get(m.user_id) || undefined,
    roll_no: rollNos[m.user_id] ?? null,
  }))

  return {
    ...data,
    members: enrichedMembers,
    coordinator: data.coordinator_id ? profileMap.get(data.coordinator_id) : undefined,
    member_count: counts[classroomId]?.members ?? enrichedMembers.length,
    student_count: counts[classroomId]?.students ?? 0,
  } as ClassroomWithDetails
}

// --- Members ---

export async function addClassroomMember(classroomId: string, userId: string, role: ClassroomMemberRole): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_members')
    .insert({ classroom_id: classroomId, user_id: userId, role })

  if (error) {
    // Ignore duplicate
    if (error.code === '23505') return true
    console.error('Failed to add classroom member:', error.message)
    return false
  }
  return true
}

export async function addMemberByEmail(classroomId: string, email: string): Promise<{ success: boolean; error?: string }> {
  const { data: profile, error: profileError } = await profileDirectory()
    .select('id, role')
    .eq('email', email.trim().toLowerCase())
    .single()

  if (profileError || !profile) {
    return { success: false, error: 'User not found with that email' }
  }

  // Auto-detect classroom role from profile role
  const classroomRole: ClassroomMemberRole = profile.role === 'student' ? 'student' : 'teacher'

  const success = await addClassroomMember(classroomId, profile.id, classroomRole)
  return { success, error: success ? undefined : 'Failed to add member' }
}

export async function deleteClassroom(classroomId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classrooms')
    .delete()
    .eq('id', classroomId)

  if (error) {
    console.error('Failed to delete classroom:', error.message)
    return false
  }
  return true
}

export async function removeClassroomMember(classroomId: string, userId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_members')
    .delete()
    .eq('classroom_id', classroomId)
    .eq('user_id', userId)

  if (error) {
    console.error('Failed to remove classroom member:', error.message)
    return false
  }
  return true
}

// --- Folders ---

export async function createFolder(input: {
  classroom_id: string
  type: FolderType
  title: string
  description?: string
  due_date?: string
}, createdBy: string): Promise<ClassroomFolder | null> {
  const id = crypto.randomUUID()
  const { error } = await supabase
    .from('classroom_folders')
    .insert({
      id,
      classroom_id: input.classroom_id,
      type: input.type,
      title: input.title,
      description: input.description || null,
      due_date: input.due_date || null,
      created_by: createdBy,
    })

  if (error) {
    console.error('Failed to create folder:', error.message)
    return null
  }

  return {
    id,
    classroom_id: input.classroom_id,
    type: input.type,
    title: input.title,
    description: input.description || null,
    due_date: input.due_date || null,
    sort_order: 0,
    created_by: createdBy,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export async function updateFolder(folderId: string, input: {
  title?: string
  description?: string | null
  due_date?: string | null
}): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_folders')
    .update({
      title: input.title,
      description: input.description,
      due_date: input.due_date,
      updated_at: new Date().toISOString(),
    })
    .eq('id', folderId)

  if (error) {
    console.error('Failed to update folder:', error.message)
    return false
  }
  return true
}

export async function updateFolderOrder(folderId: string, sortOrder: number): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_folders')
    .update({ sort_order: sortOrder, updated_at: new Date().toISOString() })
    .eq('id', folderId)
  if (error) {
    console.error('Failed to update folder order:', error.message)
    return false
  }
  return true
}

export async function fetchFolders(classroomId: string, type: FolderType): Promise<ClassroomFolder[]> {
  const { data, error } = await supabase
    .from('classroom_folders')
    .select('*')
    .eq('classroom_id', classroomId)
    .eq('type', type)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Failed to fetch folders:', error.message)
    return []
  }

  return (data ?? []) as ClassroomFolder[]
}

export async function deleteFolder(folderId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_folders')
    .delete()
    .eq('id', folderId)
  return !error
}

// --- Files ---

export async function createFile(input: {
  folder_id: string
  title: string
  description?: string
  due_date?: string
  requires_submission?: boolean
  submission_type?: SubmissionType
  requires_check?: boolean
  edu_points?: number
  attachment_url?: string
  attachment_name?: string
}, createdBy: string): Promise<ClassroomFile | null> {
  const id = crypto.randomUUID()
  const eduPoints = Math.max(0, Math.round(input.edu_points || 0))
  const { error } = await supabase
    .from('classroom_files')
    .insert({
      id,
      folder_id: input.folder_id,
      title: input.title,
      description: input.description || null,
      due_date: input.due_date || null,
      requires_submission: input.requires_submission || false,
      submission_type: input.requires_submission ? (input.submission_type || 'text') : null,
      requires_check: input.requires_check || false,
      edu_points: eduPoints,
      attachment_url: input.attachment_url || null,
      attachment_name: input.attachment_name || null,
      created_by: createdBy,
    })

  if (error) {
    console.error('Failed to create file:', error.message)
    return null
  }

  return {
    id,
    folder_id: input.folder_id,
    title: input.title,
    description: input.description || null,
    due_date: input.due_date || null,
    requires_submission: input.requires_submission || false,
    submission_type: input.requires_submission ? (input.submission_type || 'text') : null,
    requires_check: input.requires_check || false,
    edu_points: eduPoints,
    attachment_url: input.attachment_url || null,
    attachment_name: input.attachment_name || null,
    sort_order: 0,
    created_by: createdBy,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export async function fetchFilesForFolder(folderId: string): Promise<ClassroomFile[]> {
  const { data, error } = await supabase
    .from('classroom_files')
    .select('*')
    .eq('folder_id', folderId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Failed to fetch files:', error.message)
    return []
  }
  return (data ?? []) as ClassroomFile[]
}

export async function deleteFile(fileId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_files')
    .delete()
    .eq('id', fileId)
  return !error
}

export async function updateFile(fileId: string, input: {
  title: string
  description?: string | null
  due_date?: string | null
  requires_submission?: boolean
  requires_check?: boolean
  edu_points?: number
  attachment_url?: string | null
  attachment_name?: string | null
}): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_files')
    .update({
      title: input.title,
      description: input.description ?? null,
      due_date: input.due_date ?? null,
      requires_submission: input.requires_submission ?? false,
      requires_check: input.requires_check ?? false,
      edu_points: Math.max(0, Math.round(input.edu_points || 0)),
      attachment_url: input.attachment_url ?? null,
      attachment_name: input.attachment_name ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', fileId)

  if (error) {
    console.error('Failed to update file:', error.message)
    return false
  }
  return true
}

// --- File Progress ---

export async function updateFileProgress(fileId: string, studentId: string, status: FileStatus): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_file_progress')
    .upsert({
      file_id: fileId,
      student_id: studentId,
      status,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'file_id,student_id' })

  if (error) {
    console.error('Failed to update file progress:', error.message)
    return false
  }
  return true
}

export async function fetchFileProgress(fileId: string): Promise<FileProgress[]> {
  const { data, error } = await supabase
    .from('classroom_file_progress')
    .select('*')
    .eq('file_id', fileId)

  if (error) {
    console.error('Failed to fetch file progress:', error.message)
    return []
  }
  return (data ?? []) as FileProgress[]
}

export async function fetchProgressForStudent(studentId: string, fileIds: string[]): Promise<FileProgress[]> {
  if (fileIds.length === 0) return []
  const { data, error } = await supabase
    .from('classroom_file_progress')
    .select('*')
    .eq('student_id', studentId)
    .in('file_id', fileIds)

  if (error) {
    console.error('Failed to fetch student progress:', error.message)
    return []
  }
  return (data ?? []) as FileProgress[]
}

// --- Submissions ---

export async function submitWork(fileId: string, studentId: string, content: string, submissionType: SubmissionType): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_submissions')
    .upsert({
      file_id: fileId,
      student_id: studentId,
      content,
      submission_type: submissionType,
      submitted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'file_id,student_id' })

  if (error) {
    console.error('Failed to submit work:', error.message)
    return false
  }
  return true
}

export async function fetchSubmissions(fileId: string): Promise<FileSubmission[]> {
  const { data, error } = await supabase
    .from('classroom_submissions')
    .select('*')
    .eq('file_id', fileId)

  if (error) {
    console.error('Failed to fetch submissions:', error.message)
    return []
  }
  return (data ?? []) as FileSubmission[]
}

export async function fetchStudentSubmissionsForFiles(fileIds: string[], studentId: string): Promise<FileSubmission[]> {
  if (fileIds.length === 0) return []
  const { data, error } = await supabase
    .from('classroom_submissions')
    .select('*')
    .eq('student_id', studentId)
    .in('file_id', fileIds)

  if (error) {
    console.error('Failed to fetch student submissions:', error.message)
    return []
  }
  return (data ?? []) as FileSubmission[]
}

// --- Assessments ---

export async function createAssessment(input: {
  classroom_id: string
  title: string
  description?: string
  date?: string
  tag: AssessmentTag
  report_card_title?: string | null
  max_marks?: number
  in_overall?: boolean
  edu_points_per_mark?: number
}, createdBy: string): Promise<ClassroomAssessment | null> {
  const id = crypto.randomUUID()
  const maxMarks = input.max_marks && input.max_marks > 0 ? input.max_marks : 100
  const { error } = await supabase
    .from('classroom_assessments')
    .insert({
      id,
      classroom_id: input.classroom_id,
      title: input.title,
      description: input.description || null,
      date: input.date || null,
      tag: input.tag,
      report_card_title: input.report_card_title || null,
      max_marks: maxMarks,
      in_overall: input.in_overall ?? true,
      edu_points_per_mark: input.edu_points_per_mark ?? 0,
      created_by: createdBy,
    })

  if (error) {
    console.error('Failed to create assessment:', error.message)
    return null
  }

  return {
    id,
    classroom_id: input.classroom_id,
    title: input.title,
    description: input.description || null,
    date: input.date || null,
    tag: input.tag,
    report_card_title: input.report_card_title || null,
    max_marks: maxMarks,
    conversion_total: null,
    in_overall: input.in_overall ?? true,
    edu_points_per_mark: input.edu_points_per_mark ?? 0,
    created_by: createdBy,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export async function fetchAssessments(classroomId: string): Promise<ClassroomAssessment[]> {
  const { data, error } = await supabase
    .from('classroom_assessments')
    .select('*')
    .eq('classroom_id', classroomId)
    .order('date', { ascending: false })

  if (error) {
    console.error('Failed to fetch assessments:', error.message)
    return []
  }
  return (data ?? []) as ClassroomAssessment[]
}

export async function deleteAssessment(assessmentId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_assessments')
    .delete()
    .eq('id', assessmentId)
  return !error
}

export async function updateAssessment(
  assessmentId: string,
  updates: Partial<Pick<ClassroomAssessment, 'title' | 'description' | 'date' | 'tag' | 'report_card_title' | 'max_marks' | 'conversion_total' | 'in_overall' | 'edu_points_per_mark'>>
): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_assessments')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', assessmentId)
  if (error) { console.error('Failed to update assessment:', error.message); return false }

  // Max marks is uniform for the whole assessment — cascade it onto every
  // existing mark row so per-student totals never drift out of sync.
  if (updates.max_marks != null) {
    const { error: cascadeError } = await supabase
      .from('classroom_assessment_marks')
      .update({ max_marks: updates.max_marks, updated_at: new Date().toISOString() })
      .eq('assessment_id', assessmentId)
    if (cascadeError) {
      console.error('Failed to cascade max_marks to existing marks:', cascadeError.message)
      return false
    }
  }
  return true
}

export async function upsertAssessmentMark(
  assessmentId: string,
  studentId: string,
  marks: number | null,
  maxMarks: number,
  isAbsent: boolean = false,
): Promise<boolean> {
  // Defensive validation — the UI already prevents these, but never trust
  // the caller alone for data integrity.
  if (marks != null && !isAbsent && (marks < 0 || marks > maxMarks)) {
    console.error('Rejected mark outside valid range:', marks, 'max:', maxMarks)
    return false
  }

  const { error } = await supabase
    .from('classroom_assessment_marks')
    .upsert({
      assessment_id: assessmentId,
      student_id: studentId,
      marks: isAbsent ? null : marks,
      max_marks: maxMarks,
      is_absent: isAbsent,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'assessment_id,student_id' })

  if (error) {
    console.error('Failed to upsert mark:', error.message)
    return false
  }
  return true
}

/** Batch form of upsertAssessmentMark — one round trip for a whole marksheet
 *  instead of one upsert per student. Entries failing the same range check
 *  upsertAssessmentMark applies are silently dropped from the batch. */
export async function upsertAssessmentMarks(
  assessmentId: string,
  entries: { studentId: string; marks: number | null; maxMarks: number; isAbsent?: boolean }[],
): Promise<boolean> {
  const rows = entries
    .filter(e => e.isAbsent || e.marks == null || (e.marks >= 0 && e.marks <= e.maxMarks))
    .map(e => ({
      assessment_id: assessmentId,
      student_id: e.studentId,
      marks: e.isAbsent ? null : e.marks,
      max_marks: e.maxMarks,
      is_absent: e.isAbsent ?? false,
      updated_at: new Date().toISOString(),
    }))
  if (rows.length === 0) return true

  const { error } = await supabase
    .from('classroom_assessment_marks')
    .upsert(rows, { onConflict: 'assessment_id,student_id' })

  if (error) {
    console.error('Failed to upsert marks:', error.message)
    return false
  }
  return true
}

export async function fetchAssessmentMarks(assessmentId: string): Promise<AssessmentMark[]> {
  const { data, error } = await supabase
    .from('classroom_assessment_marks')
    .select('*')
    .eq('assessment_id', assessmentId)

  if (error) {
    console.error('Failed to fetch marks:', error.message)
    return []
  }
  return (data ?? []) as AssessmentMark[]
}

/** One student's marks across a set of assessments, in one round trip instead
 *  of fetching every student's marks per assessment and filtering client-side. */
export async function fetchStudentAssessmentMarks(
  studentId: string,
  assessmentIds: string[],
): Promise<Record<string, AssessmentMark>> {
  if (assessmentIds.length === 0) return {}
  const { data, error } = await supabase
    .from('classroom_assessment_marks')
    .select('*')
    .eq('student_id', studentId)
    .in('assessment_id', assessmentIds)

  if (error) {
    console.error('Failed to fetch student marks:', error.message)
    return {}
  }
  const byAssessment: Record<string, AssessmentMark> = {}
  for (const m of (data ?? []) as AssessmentMark[]) byAssessment[m.assessment_id] = m
  return byAssessment
}

export interface StudentMarkWithContext {
  marks: number | null
  max_marks: number
  assessment_title: string
  assessment_date: string | null
  classroom_title: string
  classroom_start_date: string | null
}

export async function fetchMarksForStudent(studentId: string): Promise<StudentMarkWithContext[]> {
  const { data, error } = await supabase
    .from('classroom_assessment_marks')
    .select(`
      marks, max_marks,
      classroom_assessments (
        title, date,
        classrooms ( title, start_date )
      )
    `)
    .eq('student_id', studentId)

  if (error) {
    console.error('Failed to fetch student marks:', error.message)
    return []
  }

  return (data ?? []).map((d: any) => ({
    marks: d.marks,
    max_marks: d.max_marks,
    assessment_title: d.classroom_assessments?.title ?? '—',
    assessment_date: d.classroom_assessments?.date ?? null,
    classroom_title: d.classroom_assessments?.classrooms?.title ?? '—',
    classroom_start_date: d.classroom_assessments?.classrooms?.start_date ?? null,
  }))
}

// --- Assessment components ---
//
// A component splits one assessment into named parts that are marked
// separately ("Lab" /20, "Examination" /80) but reported as one score.
// `classroom_assessment_marks` stays the student's total for the assessment and
// is recomputed by the database from the component marks, so none of the
// readers above (report cards, the class-wide matrix, the academic record) had
// to learn about components to keep adding up correctly.

/** Components of the given assessments, keyed by assessment id and already in
 *  display order. An assessment scored as a single total is simply absent from
 *  the map. */
export async function fetchAssessmentComponents(
  assessmentIds: string[],
): Promise<Record<string, AssessmentComponent[]>> {
  if (assessmentIds.length === 0) return {}
  const { data, error } = await supabase
    .from('classroom_assessment_components')
    .select('*')
    .in('assessment_id', assessmentIds)
    .order('position', { ascending: true })
    .order('name', { ascending: true })

  if (error) {
    console.error('Failed to fetch assessment components:', error.message)
    return {}
  }
  const byAssessment: Record<string, AssessmentComponent[]> = {}
  for (const c of (data ?? []) as AssessmentComponent[]) {
    const list = byAssessment[c.assessment_id] ?? []
    list.push(c)
    byAssessment[c.assessment_id] = list
  }
  return byAssessment
}

export interface AssessmentComponentDraft {
  /** Set when editing an existing component, absent when adding one. */
  id?: string
  name: string
  max_marks: number
}

/** Replaces an assessment's component set in one go: drafts carrying an id are
 *  updated in place (so marks already entered survive a rename or a
 *  re-weighting), drafts without one are created, and components no longer in
 *  the list are deleted along with their marks. An empty list turns the
 *  assessment back into a single total typed by hand.
 *
 *  Totals are deliberately not written here — the database recomputes them
 *  from the components on every change. */
export async function saveAssessmentComponents(
  assessmentId: string,
  drafts: AssessmentComponentDraft[],
): Promise<AssessmentComponent[] | null> {
  const cleaned = drafts
    .map((d, i) => ({ id: d.id, name: d.name.trim(), max_marks: d.max_marks, position: i }))
    .filter(d => d.name !== '' && isFinite(d.max_marks) && d.max_marks > 0)

  const keptIds = cleaned.map(d => d.id).filter((id): id is string => !!id)

  // Removals go first: a component renamed to a name one of the removed ones
  // was holding would otherwise collide on the (assessment_id, name) unique
  // constraint.
  const removals = supabase
    .from('classroom_assessment_components')
    .delete()
    .eq('assessment_id', assessmentId)
  const { error: deleteError } = keptIds.length > 0
    ? await removals.not('id', 'in', `(${keptIds.map(id => `"${id}"`).join(',')})`)
    : await removals

  if (deleteError) {
    console.error('Failed to remove assessment components:', deleteError.message)
    return null
  }

  if (cleaned.length === 0) return []

  // Every row carries an id — new ones included — so the batch is a single
  // upsert rather than an insert and an update with different column sets.
  const rows = cleaned.map(d => ({
    id: d.id ?? crypto.randomUUID(),
    assessment_id: assessmentId,
    name: d.name,
    max_marks: d.max_marks,
    position: d.position,
    updated_at: new Date().toISOString(),
  }))

  const { data, error } = await supabase
    .from('classroom_assessment_components')
    .upsert(rows, { onConflict: 'id' })
    .select()

  if (error) {
    console.error('Failed to save assessment components:', error.message)
    return null
  }
  return ((data ?? []) as AssessmentComponent[])
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
}

/** Every student's component marks for one assessment — the marksheet grid. */
export async function fetchAssessmentComponentMarks(
  assessmentId: string,
): Promise<AssessmentComponentMark[]> {
  const { data, error } = await supabase
    .from('classroom_assessment_component_marks')
    .select('*, classroom_assessment_components!inner(assessment_id)')
    .eq('classroom_assessment_components.assessment_id', assessmentId)

  if (error) {
    console.error('Failed to fetch component marks:', error.message)
    return []
  }
  // Drop the join-only column so callers see a plain component mark.
  return (data ?? []).map(
    ({ classroom_assessment_components: _joined, ...m }) => m as AssessmentComponentMark
  )
}

/** One student's component marks across a set of assessments, keyed by
 *  component id. Keys off the assessment rather than a component id list, so it
 *  can run alongside (rather than after) the components query itself. */
export async function fetchStudentComponentMarks(
  studentId: string,
  assessmentIds: string[],
): Promise<Record<string, AssessmentComponentMark>> {
  if (assessmentIds.length === 0) return {}
  const { data, error } = await supabase
    .from('classroom_assessment_component_marks')
    .select('*, classroom_assessment_components!inner(assessment_id)')
    .eq('student_id', studentId)
    .in('classroom_assessment_components.assessment_id', assessmentIds)

  if (error) {
    console.error('Failed to fetch student component marks:', error.message)
    return {}
  }
  const byComponent: Record<string, AssessmentComponentMark> = {}
  for (const row of data ?? []) {
    const { classroom_assessment_components: _joined, ...m } = row
    byComponent[(m as AssessmentComponentMark).component_id] = m as AssessmentComponentMark
  }
  return byComponent
}

/** Saves a whole component marksheet. A cell left blank is deleted rather than
 *  stored as a null mark, so "never entered" and "entered as nothing" stay the
 *  same thing and a student with an empty sheet keeps no total at all. */
export async function upsertAssessmentComponentMarks(
  entries: { componentId: string; studentId: string; marks: number | null; isAbsent: boolean }[],
): Promise<boolean> {
  const now = new Date().toISOString()

  const rows = entries
    .filter(e => e.isAbsent || e.marks != null)
    .map(e => ({
      component_id: e.componentId,
      student_id: e.studentId,
      marks: e.isAbsent ? null : e.marks,
      is_absent: e.isAbsent,
      updated_at: now,
    }))

  // Blanks, grouped by component: PostgREST cannot filter on a composite
  // (component, student) list, and there are only ever a handful of components.
  const blanksByComponent = new Map<string, string[]>()
  for (const e of entries) {
    if (e.isAbsent || e.marks != null) continue
    const list = blanksByComponent.get(e.componentId) ?? []
    list.push(e.studentId)
    blanksByComponent.set(e.componentId, list)
  }

  const [upsertResult, ...deleteResults] = await Promise.all([
    rows.length > 0
      ? supabase
          .from('classroom_assessment_component_marks')
          .upsert(rows, { onConflict: 'component_id,student_id' })
      : Promise.resolve({ error: null }),
    ...Array.from(blanksByComponent.entries()).map(([componentId, studentIds]) =>
      supabase
        .from('classroom_assessment_component_marks')
        .delete()
        .eq('component_id', componentId)
        .in('student_id', studentIds)
    ),
  ])

  const failure = [upsertResult, ...deleteResults].find(r => r.error)
  if (failure?.error) {
    console.error('Failed to save component marks:', failure.error.message)
    return false
  }
  return true
}

// --- Discussion ---

export async function uploadDiscussionFile(
  file: File,
  classroomId: string,
  userId: string,
): Promise<{ url: string; name: string; type: 'image' | 'document' } | null> {
  const isImage = file.type.startsWith('image/')
  const compressed = isImage ? await compressImageIfNeeded(file) : file
  const ext  = compressed.name.split('.').pop() ?? 'bin'
  const path = `discussions/${classroomId}/${userId}/${Date.now()}.${ext}`
  const { error } = await supabase.storage.from('classroom-files').upload(path, compressed, { cacheControl: '31536000' })
  if (error) return null
  const { data } = supabase.storage.from('classroom-files').getPublicUrl(path)
  return { url: data.publicUrl, name: compressed.name, type: isImage ? 'image' : 'document' }
}

export async function createDiscussionPost(classroomId: string, userId: string, content: string, parentId?: string): Promise<DiscussionPost | null> {
  const id = crypto.randomUUID()
  const { error } = await supabase
    .from('classroom_discussions')
    .insert({
      id,
      classroom_id: classroomId,
      user_id: userId,
      content,
      parent_id: parentId || null,
    })

  if (error) {
    console.error('Failed to create discussion post:', error.message)
    return null
  }

  return {
    id,
    classroom_id: classroomId,
    user_id: userId,
    content,
    parent_id: parentId || null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export async function fetchDiscussionPosts(classroomId: string): Promise<DiscussionPost[]> {
  const { data, error } = await supabase
    .from('classroom_discussions')
    .select('*')
    .eq('classroom_id', classroomId)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Failed to fetch discussions:', error.message)
    return []
  }

  // Fetch user profiles
  const userIds = [...new Set((data ?? []).map((d: DiscussionPost) => d.user_id))]
  let profiles: UserProfile[] = []
  if (userIds.length > 0) {
    const { data: profilesData } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .in('id', userIds)
    profiles = (profilesData ?? []) as UserProfile[]
  }
  const profileMap = new Map(profiles.map((p) => [p.id, p]))

  const posts = (data ?? []).map((d: DiscussionPost) => ({
    ...d,
    user: profileMap.get(d.user_id),
  })) as DiscussionPost[]

  // Organize into tree: top-level posts with replies
  const topLevel = posts.filter((p) => !p.parent_id)
  const replies = posts.filter((p) => p.parent_id)

  for (const post of topLevel) {
    post.replies = replies.filter((r) => r.parent_id === post.id)
  }

  return topLevel
}

export async function deleteDiscussionPost(postId: string): Promise<boolean> {
  const { error } = await supabase
    .from('classroom_discussions')
    .delete()
    .eq('id', postId)
  return !error
}

// --- Helpers ---

export async function fetchCoordinators(): Promise<UserProfile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('role', 'coordinator')
    .order('full_name', { ascending: true })

  if (error) {
    console.error('Failed to fetch coordinators:', error.message)
    return []
  }
  return (data ?? []) as UserProfile[]
}

/** Fetches ALL file progress records across the given file IDs (any student). For staff use. */
export async function fetchProgressForFiles(fileIds: string[]): Promise<FileProgress[]> {
  if (fileIds.length === 0) return []
  const { data, error } = await supabase
    .from('classroom_file_progress')
    .select('*')
    .in('file_id', fileIds)

  if (error) {
    console.error('Failed to fetch progress for files:', error.message)
    return []
  }
  return (data ?? []) as FileProgress[]
}

/** Extracts a YouTube embed URL from any YouTube share/watch/embed link. Returns null if not YouTube. */
export function extractYouTubeEmbedUrl(url: string): string | null {
  const patterns = [
    /youtube\.com\/watch\?(?:.*&)?v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
  ]
  for (const pattern of patterns) {
    const match = url.match(pattern)
    if (match) return `https://www.youtube.com/embed/${match[1]}`
  }
  return null
}

/** Uploads a document file to Supabase storage and returns its public URL and name.
 *  Requires a 'classroom-files' storage bucket in Supabase with public read access.
 *  Max size: 20 MB. Returns { url, name } on success or { error } on failure. */
export async function uploadClassroomFile(
  classroomId: string,
  file: File,
): Promise<{ url: string; name: string } | { error: string }> {
  const MAX_SIZE = 20 * 1024 * 1024 // 20 MB
  if (file.size > MAX_SIZE) {
    return { error: `File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum is 20 MB.` }
  }

  const compressed = await compressImageIfNeeded(file)
  const safeName = compressed.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `${classroomId}/${Date.now()}_${safeName}`

  const { data, error } = await supabase.storage
    .from('classroom-files')
    .upload(path, compressed, { upsert: false, cacheControl: '31536000' })

  if (error) {
    console.error('Failed to upload file:', error.message)
    const msg = error.message.toLowerCase()
    if (msg.includes('bucket') || msg.includes('not found') || msg.includes('does not exist')) {
      return { error: 'Storage bucket "classroom-files" not found. Please create it in Supabase Storage with public read access.' }
    }
    if (msg.includes('policy') || msg.includes('permission') || msg.includes('unauthorized')) {
      return { error: 'Upload permission denied. Check the storage bucket RLS policies.' }
    }
    return { error: `Upload failed: ${error.message}` }
  }

  const { data: { publicUrl } } = supabase.storage
    .from('classroom-files')
    .getPublicUrl(data.path)

  return { url: publicUrl, name: file.name }
}

/** Uploads a student submission file to Supabase storage.
 *  Uses the same 'classroom-files' bucket, under a 'submissions' prefix.
 *  Max size: 20 MB. Returns { url, name } on success or { error } on failure. */
export async function uploadSubmissionFile(
  fileId: string,
  studentId: string,
  file: File,
): Promise<{ url: string; name: string } | { error: string }> {
  const MAX_SIZE = 20 * 1024 * 1024
  if (file.size > MAX_SIZE) {
    return { error: `File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum is 20 MB.` }
  }

  const compressed = await compressImageIfNeeded(file)
  const safeName = compressed.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `submissions/${fileId}/${studentId}/${Date.now()}_${safeName}`

  const { data, error } = await supabase.storage
    .from('classroom-files')
    .upload(path, compressed, { upsert: true, cacheControl: '31536000' })

  if (error) {
    console.error('Failed to upload submission file:', error.message)
    const msg = error.message.toLowerCase()
    if (msg.includes('bucket') || msg.includes('not found') || msg.includes('does not exist')) {
      return { error: 'Storage bucket "classroom-files" not found. Please create it in Supabase Storage.' }
    }
    return { error: `Upload failed: ${error.message}` }
  }

  const { data: { publicUrl } } = supabase.storage
    .from('classroom-files')
    .getPublicUrl(data.path)

  return { url: publicUrl, name: file.name }
}

export async function fetchStudentMembers(classroomId: string): Promise<(ClassroomMember & { user: UserProfile })[]> {
  const { data: members, error } = await supabase
    .from('classroom_members')
    .select('*')
    .eq('classroom_id', classroomId)
    .eq('role', 'student')

  if (error || !members || members.length === 0) return []

  const userIds = members.map((m: ClassroomMember) => m.user_id)
  const { data: profiles } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .in('id', userIds)

  const profileMap = new Map((profiles ?? []).map((p: UserProfile) => [p.id, p]))

  return members
    .map((m: ClassroomMember) => ({
      ...m,
      user: profileMap.get(m.user_id),
    }))
    .filter((m: ClassroomMember & { user?: UserProfile }) => m.user) as (ClassroomMember & { user: UserProfile })[]
}

export interface ClassroomStudentLite {
  id: string
  full_name: string
  avatar_url: string | null
}

/** A classroom's students as id / name / photo only, in one round trip and
 *  sorted by name — for pickers that need no more than that. */
export async function fetchStudentRoster(classroomId: string): Promise<ClassroomStudentLite[]> {
  const { data, error } = await supabase
    .from('classroom_members')
    .select('profiles(id, full_name, avatar_url)')
    .eq('classroom_id', classroomId)
    .eq('role', 'student')

  if (error) {
    console.error('Failed to fetch classroom roster:', error.message)
    return []
  }
  return ((data ?? []) as unknown as { profiles: ClassroomStudentLite | null }[])
    .map(r => r.profiles)
    .filter((p): p is ClassroomStudentLite => !!p)
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
}

// Batch-fetch profiles for a set of ids (e.g. the `created_by` of a page's
// folders/files/assessments) and return them keyed by id, so callers can look
// up "created by" names without one round trip per row.
export async function fetchProfilesByIds(
  ids: (string | null | undefined)[],
  // Callers that render a name and an avatar (rather than a whole profile) can
  // narrow this; the default keeps every existing caller's shape unchanged.
  columns: string = PROFILE_COLUMNS,
): Promise<Record<string, UserProfile>> {
  const uniqueIds = [...new Set(ids.filter((id): id is string => !!id))]
  if (uniqueIds.length === 0) return {}

  const { data } = await supabase
    .from('profiles')
    .select(columns)
    .in('id', uniqueIds)

  const map: Record<string, UserProfile> = {}
  // `columns` is a runtime string, so supabase-js can't infer the row shape.
  for (const p of ((data ?? []) as unknown as UserProfile[])) map[p.id] = p
  return map
}

// Fetch all files across all folders for a classroom (for student dashboard calendar)
export async function fetchAllFilesForClassroom(classroomId: string): Promise<(ClassroomFile & { folder: ClassroomFolder })[]> {
  const { data: folders, error: fErr } = await supabase
    .from('classroom_folders')
    .select('*')
    .eq('classroom_id', classroomId)

  if (fErr || !folders || folders.length === 0) return []

  const folderIds = folders.map((f: ClassroomFolder) => f.id)
  const { data: files, error: fileErr } = await supabase
    .from('classroom_files')
    .select('*')
    .in('folder_id', folderIds)
    .order('due_date', { ascending: true })

  if (fileErr) return []

  const folderMap = new Map(folders.map((f: ClassroomFolder) => [f.id, f]))

  return (files ?? []).map((f: ClassroomFile) => ({
    ...f,
    folder: folderMap.get(f.folder_id)!,
  }))
}

// Batched version of fetchAllFilesForClassroom: same "all folder types, no
// date filter" semantics, but one round trip across every classroom instead
// of one round-trip pair per classroom. Pass startDate/endDate to also
// restrict to a due-date window (still all folder types, unlike
// fetchClassroomFilesForDateRange below which is coursework-only).
export async function fetchClassroomFilesBatch(
  classroomIds: string[],
  dateRange?: { startDate: string; endDate: string },
): Promise<(ClassroomFile & { folder: ClassroomFolder })[]> {
  if (classroomIds.length === 0) return []

  const { data: folders, error: fErr } = await supabase
    .from('classroom_folders')
    .select('*')
    .in('classroom_id', classroomIds)

  if (fErr || !folders || folders.length === 0) return []

  const folderIds = (folders as ClassroomFolder[]).map(f => f.id)
  let query = supabase
    .from('classroom_files')
    .select('*')
    .in('folder_id', folderIds)
    .order('due_date', { ascending: true })

  if (dateRange) {
    query = query.gte('due_date', dateRange.startDate).lte('due_date', dateRange.endDate)
  }

  const { data: files, error: fileErr } = await query
  if (fileErr) return []

  const folderMap = new Map((folders as ClassroomFolder[]).map(f => [f.id, f]))
  return (files ?? []).map((f: ClassroomFile) => ({
    ...f,
    folder: folderMap.get(f.folder_id)!,
  }))
}

// Fetch classwork files across multiple classrooms filtered to a due-date range.
// Used by the SmartboardWeeklyCalendar to show CW chips alongside HW tasks.
export async function fetchClassroomFilesForDateRange(
  classroomIds: string[],
  startDate: string,
  endDate: string,
): Promise<(ClassroomFile & { folder: ClassroomFolder })[]> {
  if (classroomIds.length === 0) return []

  const { data: folders } = await supabase
    .from('classroom_folders')
    .select('*')
    .in('classroom_id', classroomIds)
    .eq('type', 'coursework')

  if (!folders || folders.length === 0) return []

  const folderIds = (folders as ClassroomFolder[]).map(f => f.id)
  const { data: files } = await supabase
    .from('classroom_files')
    .select('*')
    .in('folder_id', folderIds)
    .gte('due_date', startDate)
    .lte('due_date', endDate)
    .order('due_date', { ascending: true })

  if (!files) return []

  const folderMap = new Map((folders as ClassroomFolder[]).map(f => [f.id, f]))
  return (files as ClassroomFile[]).map(f => ({ ...f, folder: folderMap.get(f.folder_id)! }))
}

// ── Report Card Titles & Remarks ─────────────────────────────────────────────

export interface ReportCardRemark {
  id: string
  student_id: string
  report_card_title: string
  author_id: string
  remark: string
  created_at: string
  updated_at: string
  /** Hydrated by fetchRemarksForStudent — only the fields a remark bubble
   *  renders, so the lookup does not pull whole profile rows. */
  author?: RemarkAuthor
}

export type RemarkAuthor = Pick<UserProfile, 'id' | 'full_name' | 'role' | 'avatar_url'>

/** Hard-coded default report card titles. These are always available in the
 *  picker without needing a row in `report_card_titles`. */
export const DEFAULT_REPORT_CARD_TITLES: string[] = [
  'Term 1', 'Term 2', 'Term 3', 'Term 4',
  'Mid Term', 'Final Term',
  'Monthly Test - January', 'Monthly Test - February', 'Monthly Test - March',
  'Monthly Test - April', 'Monthly Test - May', 'Monthly Test - June',
  'Monthly Test - July', 'Monthly Test - August', 'Monthly Test - September',
  'Monthly Test - October', 'Monthly Test - November', 'Monthly Test - December',
  'Practice 1', 'Practice 2', 'Practice 3', 'Practice 4', 'Practice 5', 'Practice 6',
  'Practice 7', 'Practice 8', 'Practice 9', 'Practice 10', 'Practice 11', 'Practice 12',
]

/** Reference data for the report-card views: a handful of rows that changes
 *  only when an admin edits it, but was refetched on every mount (switching
 *  the staff Individual/Class Marks tabs remounts the view). Cached for the
 *  page session and invalidated by the writes below. */
let reportCardTitleCache: string[] | null = null
let gradeSectionCache: { grade: number; section: string }[] | null = null

/** The site_settings key listing the built-in titles an admin has removed
 *  from the suggestions (a JSON array). Only an admin writes site_settings. */
const HIDDEN_TITLES_KEY = 'report_card_titles_hidden'

async function fetchHiddenDefaultTitles(): Promise<string[]> {
  const { data, error } = await supabase
    .from('site_settings')
    .select('value')
    .eq('key', HIDDEN_TITLES_KEY)
    .maybeSingle()
  if (error) {
    console.error('Failed to fetch removed report card titles:', error.message)
    return []
  }
  const value: unknown = data?.value
  return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string') : []
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Fetches the suggested report card titles: the built-in ones an admin has
 *  not removed, then the school's own. */
export async function fetchAllReportCardTitles(): Promise<string[]> {
  if (reportCardTitleCache) return reportCardTitleCache
  const [{ data, error }, hidden] = await Promise.all([
    supabase
      .from('report_card_titles')
      .select('title')
      .order('title', { ascending: true }),
    fetchHiddenDefaultTitles(),
  ])
  const defaults = DEFAULT_REPORT_CARD_TITLES.filter(t => !hidden.some(h => sameTitle(h, t)))

  if (error) {
    console.error('Failed to fetch report card titles:', error.message)
    return defaults
  }

  const customTitles = (data ?? []).map((r: { title: string }) => r.title)
  // Preserve default ordering, then append unseen custom titles.
  const seen = new Set(defaults.map(t => t.toLowerCase()))
  const merged = [...defaults]
  for (const t of customTitles) {
    if (!seen.has(t.toLowerCase())) {
      merged.push(t)
      seen.add(t.toLowerCase())
    }
  }
  reportCardTitleCache = merged
  return merged
}

/** Persists a custom report card title (no-op if it matches a default). */
export async function createReportCardTitle(title: string, createdBy: string): Promise<boolean> {
  const trimmed = title.trim()
  if (!trimmed) return false
  // A built-in title needs no row — unless an admin removed it from the
  // suggestions, when a row of its own is what brings it back.
  const isDefault = DEFAULT_REPORT_CARD_TITLES.some(t => sameTitle(t, trimmed))
  if (isDefault && !(await fetchHiddenDefaultTitles()).some(t => sameTitle(t, trimmed))) return true

  const { error } = await supabase
    .from('report_card_titles')
    .insert({ title: trimmed, created_by: createdBy })

  if (error) {
    if (error.code === '23505') { reportCardTitleCache = null; return true } // already exists
    console.error('Failed to create report card title:', error.message)
    return false
  }
  reportCardTitleCache = null
  return true
}

/** Removes a title from the suggestions (an admin's call). The school's own
 *  title loses its row; a built-in one is listed as removed in site_settings.
 *  Assessments already tagged with it keep their tag and their marks: the
 *  title is only no longer offered. */
export async function deleteReportCardTitle(title: string): Promise<boolean> {
  const trimmed = title.trim()
  if (!trimmed) return false

  const { data: rows, error: readError } = await supabase
    .from('report_card_titles')
    .select('id, title')
  if (readError) {
    console.error('Failed to read report card titles:', readError.message)
    return false
  }
  const ids = ((rows ?? []) as { id: string; title: string }[])
    .filter(r => sameTitle(r.title, trimmed))
    .map(r => r.id)
  if (ids.length > 0) {
    const { error } = await supabase.from('report_card_titles').delete().in('id', ids)
    if (error) {
      console.error('Failed to delete report card title:', error.message)
      return false
    }
  }

  const builtIn = DEFAULT_REPORT_CARD_TITLES.find(t => sameTitle(t, trimmed))
  if (builtIn) {
    const hidden = await fetchHiddenDefaultTitles()
    if (!hidden.some(t => sameTitle(t, builtIn))) {
      const { error } = await supabase
        .from('site_settings')
        .upsert({ key: HIDDEN_TITLES_KEY, value: [...hidden, builtIn] }, { onConflict: 'key' })
      if (error) {
        console.error('Failed to remove report card title:', error.message)
        return false
      }
    }
  }
  reportCardTitleCache = null
  return true
}

/** The report card titles a grade-section's classrooms tag assessments with.
 *  The class marks picker lists these as well as the suggestions, so a title
 *  removed from the suggestions still opens the marks already under it. */
export async function fetchReportCardTitlesInUse(grade: number, section: string): Promise<string[]> {
  const today = new Date().toISOString().split('T')[0]
  // The class's classrooms, by main class or extra one; still running is
  // checked here, as a second `or` filter would not combine with the first.
  const { data: classrooms, error: clsError } = await supabase
    .from('classrooms')
    .select('id, end_date')
    .or(classroomTeachesFilter(grade, section))
  if (clsError) {
    console.error('Failed to fetch classrooms for report card titles:', clsError.message)
    return []
  }
  const ids = (classrooms ?? [])
    .filter((c: { end_date: string | null }) => !c.end_date || c.end_date >= today)
    .map((c: { id: string }) => c.id)
  if (ids.length === 0) return []
  const { data, error } = await supabase
    .from('classroom_assessments')
    .select('report_card_title')
    .in('classroom_id', ids)
    .not('report_card_title', 'is', null)
  if (error) {
    console.error('Failed to fetch report card titles in use:', error.message)
    return []
  }
  const titles = new Set((data ?? []).map((r: { report_card_title: string }) => r.report_card_title))
  return [...titles].sort((a, b) => a.localeCompare(b))
}

export interface StudentReportCardEntry {
  classroom_id: string
  classroom_title: string
  /** The class this classroom belongs to — what a report card is published
   *  against, so a staff view can show whether it has been released. */
  classroom_grade: number | null
  classroom_section: string | null
  assessment: ClassroomAssessment
  mark: AssessmentMark | null
  /** The assessment's components in display order — empty when it is scored as
   *  a single total. */
  components: AssessmentComponent[]
  /** This student's mark for each of those components, keyed by component id. */
  componentMarks: Record<string, AssessmentComponentMark>
}

/** PostgREST returns a to-one embed as a single object, but supabase-js types
 *  every embed as an array — normalise whichever shape arrives. */
function embeddedOne<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

/** Classroom fields the report-card views need off a student's memberships. */
interface ReportCardClassroom {
  id: string
  title: string
  start_date: string | null
  end_date: string | null
  /** The class this classroom counts in for the student — the level report
   *  cards are published at (see lib/reportCardPublication): the student's
   *  own class when the classroom teaches it, else its main class. */
  grade: number | null
  section: string | null
}

/** Every classroom the student belongs to, in one round trip (the membership
 *  rows carry the classroom inline instead of a second `.in('id', ids)` query).
 *  Date filtering is left to the caller: a student's membership list is small,
 *  so filtering it in JS is cheaper than another round trip. */
async function fetchStudentClassrooms(studentId: string): Promise<ReportCardClassroom[]> {
  const [{ data, error }, { data: student }] = await Promise.all([
    supabase
      .from('classroom_members')
      .select('classroom:classrooms!inner(id, title, start_date, end_date, grade, section, extra_classes)')
      .eq('user_id', studentId),
    supabase.from('profiles').select('grade, section').eq('id', studentId).maybeSingle(),
  ])

  if (error) {
    console.error('Failed to fetch student classrooms:', error.message)
    return []
  }
  // A classroom teaching several classes counts in the student's own.
  const own = student as { grade: number | null; section: string | null } | null
  return (data ?? [])
    .map(row => embeddedOne<ReportCardClassroom & Pick<Classroom, 'extra_classes'>>(row.classroom as never))
    .filter((c): c is ReportCardClassroom & Pick<Classroom, 'extra_classes'> => !!c)
    .map(({ extra_classes, ...c }) => own?.grade != null && own.section && c.grade != null
      && classroomTeaches({ ...c, extra_classes }, own.grade, own.section)
      ? { ...c, grade: own.grade, section: own.section.trim().toUpperCase() }
      : c)
}

/** True when the classroom is still running (no end date, or not yet past). */
function isActiveOn(classroom: Pick<ReportCardClassroom, 'end_date'>, today: string): boolean {
  return !classroom.end_date || classroom.end_date >= today
}

/** True when the classroom's start_date falls in the given academic year
 *  (e.g. "2025-26" matches any start_date in calendar 2025). */
function startsInAcademicYear(
  classroom: Pick<ReportCardClassroom, 'start_date'>,
  academicYear: string,
): boolean {
  if (!classroom.start_date) return false
  return parseInt(classroom.start_date.split('-')[0]) === parseInt(academicYear.split('-')[0])
}

/** Requests in flight right now, keyed by function + arguments.
 *
 *  The academics page renders the report-card digest and the full Report Cards
 *  section together, and a student's copy of each asks for the same year list
 *  and the same cards at the same moment. Coalescing means they share one
 *  request instead of issuing two identical ones. Nothing is kept once the
 *  request settles — this de-duplicates concurrent callers, it is not a cache,
 *  so no caller can be handed a stale result. */
const inFlight = new Map<string, Promise<unknown>>()

function coalesce<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined
  if (existing) return existing
  const p = run().finally(() => { inFlight.delete(key) })
  inFlight.set(key, p)
  return p
}

/** Returns distinct academic years (e.g. ["2026-27", "2025-26"]) for all
 *  classrooms the student belongs to that have a start_date set.
 *  Sorted descending so the most recent year comes first. */
export function fetchAvailableAcademicYearsForStudent(studentId: string): Promise<string[]> {
  return coalesce(`years:${studentId}`, () => loadAvailableAcademicYearsForStudent(studentId))
}

async function loadAvailableAcademicYearsForStudent(studentId: string): Promise<string[]> {
  // One round trip: the membership rows carry their classroom's start_date via
  // an inner join, so there is no second query keyed on the ids from the first.
  const { data, error } = await supabase
    .from('classroom_members')
    .select('classroom:classrooms!inner(start_date)')
    .eq('user_id', studentId)

  if (error) {
    console.error('Failed to fetch academic years:', error.message)
    return []
  }

  const years = new Set<string>()
  for (const row of data ?? []) {
    const startDate = embeddedOne<{ start_date: string | null }>(row.classroom as never)?.start_date
    if (!startDate) continue
    const y = parseInt(startDate.split('-')[0])
    years.add(`${y}-${String(y + 1).slice(-2)}`)
  }
  return Array.from(years).sort().reverse()
}

/** A student's own marks for the report-card-tagged assessments of the given
 *  classrooms. The assessment is inner-joined purely so its classroom and tag
 *  can be filtered on, which is what lets this run alongside (rather than
 *  after) the assessments query itself. */
async function fetchStudentMarksForClassrooms(
  studentId: string,
  classroomIds: string[],
): Promise<AssessmentMark[]> {
  if (classroomIds.length === 0) return []
  const { data, error } = await supabase
    .from('classroom_assessment_marks')
    .select('*, classroom_assessments!inner(classroom_id)')
    .eq('student_id', studentId)
    .in('classroom_assessments.classroom_id', classroomIds)
    .not('classroom_assessments.report_card_title', 'is', null)

  if (error) {
    console.error('Failed to fetch student marks:', error.message)
    return []
  }
  // Drop the join-only column so callers see a plain AssessmentMark.
  return (data ?? []).map(({ classroom_assessments: _joined, ...mark }) => mark as AssessmentMark)
}

/** Fetches every assessment that has a non-null `report_card_title` for the
 *  given student across classrooms they belong to, plus the student's own mark
 *  for each. When `academicYear` (e.g. "2025-26") is provided, classrooms with
 *  a matching start_date year are used (active or not). When omitted, only
 *  active classrooms (end_date null or in future) are used. */
export function fetchReportCardsForStudent(
  studentId: string,
  academicYear?: string | null,
  /** Staff views (a teacher's lookup, the academic record) pass true to see
   *  cards that have not been released yet, alongside their status. A
   *  student's own view never does — an unpublished card does not exist for
   *  them until their class teacher publishes it. */
  includeUnpublished = false,
): Promise<Map<string, StudentReportCardEntry[]>> {
  return coalesce(
    `cards:${studentId}:${academicYear ?? ''}:${includeUnpublished ? 'all' : 'published'}`,
    () => loadReportCardsForStudent(studentId, academicYear, includeUnpublished),
  )
}

async function loadReportCardsForStudent(
  studentId: string,
  academicYear?: string | null,
  includeUnpublished = false,
): Promise<Map<string, StudentReportCardEntry[]>> {
  // 1. Classrooms the student is a member of (one round trip, classroom inline).
  const classrooms = await fetchStudentClassrooms(studentId)
  const today = new Date().toISOString().split('T')[0]
  const inScope = academicYear
    ? classrooms.filter(c => startsInAcademicYear(c, academicYear))
    : classrooms.filter(c => isActiveOn(c, today))

  const filteredClassroomIds = inScope.map(c => c.id)
  if (filteredClassroomIds.length === 0) return new Map()
  const classroomMap = new Map<string, ReportCardClassroom>(inScope.map(c => [c.id, c]))

  // 2. Tagged assessments in those classrooms, and this student's marks —
  //    in parallel: the marks query keys off the assessment's classroom (an
  //    inner join) rather than off the ids the first query returns.
  const [{ data: assessments }, marks] = await Promise.all([
    supabase
      .from('classroom_assessments')
      .select('*')
      .in('classroom_id', filteredClassroomIds)
      .not('report_card_title', 'is', null)
      .order('date', { ascending: false }),
    fetchStudentMarksForClassrooms(studentId, filteredClassroomIds),
  ])

  if (!assessments || assessments.length === 0) return new Map()

  const markMap = new Map<string, AssessmentMark>(
    (marks ?? []).map((m: AssessmentMark) => [m.assessment_id, m])
  )

  // 3. The component breakdown behind those totals. Both queries key off the
  //    assessment ids, so they go out together.
  const assessmentIds = (assessments as ClassroomAssessment[]).map(a => a.id)
  const [componentsByAssessment, componentMarks] = await Promise.all([
    fetchAssessmentComponents(assessmentIds),
    fetchStudentComponentMarks(studentId, assessmentIds),
  ])

  // 4. Which of these classes have actually released their report cards. A
  //    student sees a card only once their class teacher (or a principal or
  //    admin) has published it for that grade + section and title.
  const published = includeUnpublished ? null : await fetchPublishedKeys(inScope)

  // 5. Group, dropping anything still held back.
  const grouped = new Map<string, StudentReportCardEntry[]>()
  for (const a of assessments as ClassroomAssessment[]) {
    if (!a.report_card_title) continue
    const cls = classroomMap.get(a.classroom_id)
    if (!cls) continue
    if (published && !isReleased(published, cls, a.report_card_title)) continue
    const entry: StudentReportCardEntry = {
      classroom_id: cls.id,
      classroom_title: cls.title,
      classroom_grade: cls.grade,
      classroom_section: cls.section,
      assessment: a,
      mark: markMap.get(a.id) ?? null,
      components: componentsByAssessment[a.id] ?? [],
      componentMarks,
    }
    const list = grouped.get(a.report_card_title) ?? []
    list.push(entry)
    grouped.set(a.report_card_title, list)
  }
  return grouped
}

/** A classroom's marks count toward a released card only when that card was
 *  published for the classroom's own grade + section. A classroom with no
 *  grade/section set belongs to no publishable class, so it stays held back
 *  rather than leaking through the gate. */
function isReleased(
  published: Set<string>,
  classroom: Pick<ReportCardClassroom, 'grade' | 'section'>,
  title: string,
): boolean {
  if (classroom.grade == null || !classroom.section) return false
  return published.has(publicationKey(classroom.grade, classroom.section, title))
}

/** Fetches every assessment grouped by report card title for the given
 *  student, but only across the classrooms that the *viewer* (a non-student)
 *  also belongs to. Used for the staff report-card view so a teacher only sees
 *  marks from classrooms they share. Admin/principal see everything. */
export async function fetchReportCardsForStudentAsViewer(
  studentId: string,
  viewerId: string,
  viewerRole: UserRole,
): Promise<Map<string, StudentReportCardEntry[]>> {
  const today = new Date().toISOString().split('T')[0]
  const isSeniorStaff = ['principal', 'admin'].includes(viewerRole)

  // 1-3. The student's classrooms and (for staff who aren't principal/admin)
  //      the viewer's own, fetched in parallel — neither needs the other's
  //      result — then intersected and filtered to active ones in JS.
  const [studentClassrooms, viewerMemberships] = await Promise.all([
    fetchStudentClassrooms(studentId),
    isSeniorStaff
      ? Promise.resolve(null)
      : supabase.from('classroom_members').select('classroom_id').eq('user_id', viewerId),
  ])

  if (studentClassrooms.length === 0) return new Map()

  let allowed = studentClassrooms
  if (!isSeniorStaff) {
    const viewerIds = new Set(
      (viewerMemberships?.data ?? []).map((m: { classroom_id: string }) => m.classroom_id)
    )
    allowed = studentClassrooms.filter(c => viewerIds.has(c.id))
  }

  const active = allowed.filter(c => isActiveOn(c, today))
  const activeIds = active.map(c => c.id)
  if (activeIds.length === 0) return new Map()
  const classroomMap = new Map<string, ReportCardClassroom>(active.map(c => [c.id, c]))

  // 4. Tagged assessments and the student's marks, in parallel.
  const [{ data: assessments }, marks] = await Promise.all([
    supabase
      .from('classroom_assessments')
      .select('*')
      .in('classroom_id', activeIds)
      .not('report_card_title', 'is', null)
      .order('date', { ascending: false }),
    fetchStudentMarksForClassrooms(studentId, activeIds),
  ])

  if (!assessments || assessments.length === 0) return new Map()

  const markMap = new Map<string, AssessmentMark>(
    (marks ?? []).map((m: AssessmentMark) => [m.assessment_id, m])
  )

  const assessmentIds = (assessments as ClassroomAssessment[]).map(a => a.id)
  const [componentsByAssessment, componentMarks] = await Promise.all([
    fetchAssessmentComponents(assessmentIds),
    fetchStudentComponentMarks(studentId, assessmentIds),
  ])

  const grouped = new Map<string, StudentReportCardEntry[]>()
  for (const a of assessments as ClassroomAssessment[]) {
    if (!a.report_card_title) continue
    const cls = classroomMap.get(a.classroom_id)
    if (!cls) continue
    const list = grouped.get(a.report_card_title) ?? []
    list.push({
      classroom_id: cls.id,
      classroom_title: cls.title,
      classroom_grade: cls.grade,
      classroom_section: cls.section,
      assessment: a,
      mark: markMap.get(a.id) ?? null,
      components: componentsByAssessment[a.id] ?? [],
      componentMarks,
    })
    grouped.set(a.report_card_title, list)
  }
  return grouped
}

/** Searches student profiles whose name or email matches `query`. For
 *  non-admin/principal viewers, restricts to students that share at least one
 *  classroom (active or not) with the viewer. */
export async function searchStudentsForReportCard(
  viewerId: string,
  viewerRole: UserRole,
  query: string,
  limit = 8,
): Promise<UserProfile[]> {
  const q = query.trim()
  if (q.length < 1) return []

  // Admin/principal can search everyone.
  if (['admin', 'principal'].includes(viewerRole)) {
    const { data, error } = await profileDirectory()
      .select('id, full_name, email, role, avatar_url, grade, section, created_at, updated_at')
      .eq('role', 'student')
      .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
      .order('full_name', { ascending: true })
      .limit(limit)
    if (error) {
      console.error('Failed to search students:', error.message)
      return []
    }
    return (data ?? []) as UserProfile[]
  }

  // Other staff: limited to students sharing at least one classroom.
  const { data: viewerMemberships } = await supabase
    .from('classroom_members')
    .select('classroom_id')
    .eq('user_id', viewerId)

  const viewerClassroomIds = (viewerMemberships ?? []).map(
    (m: { classroom_id: string }) => m.classroom_id
  )
  if (viewerClassroomIds.length === 0) return []

  const { data: studentMembers } = await supabase
    .from('classroom_members')
    .select('user_id')
    .in('classroom_id', viewerClassroomIds)
    .eq('role', 'student')

  const studentIds = Array.from(new Set(
    (studentMembers ?? []).map((m: { user_id: string }) => m.user_id)
  ))
  if (studentIds.length === 0) return []

  const { data, error } = await profileDirectory()
    .select('id, full_name, email, role, avatar_url, grade, section, created_at, updated_at')
    .in('id', studentIds)
    .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
    .order('full_name', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('Failed to search students:', error.message)
    return []
  }
  return (data ?? []) as UserProfile[]
}

/** Fetches all remarks for a student (across every report card title). The
 *  caller can then group them by `report_card_title`. */
export async function fetchRemarksForStudent(studentId: string): Promise<ReportCardRemark[]> {
  const { data, error } = await supabase
    .from('report_card_remarks')
    .select('*')
    .eq('student_id', studentId)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Failed to fetch remarks:', error.message)
    return []
  }
  const remarks = (data ?? []) as ReportCardRemark[]

  // Hydrate authors.
  const authorIds = Array.from(new Set(remarks.map(r => r.author_id)))
  if (authorIds.length === 0) return remarks
  // A remark bubble renders the author's name, role and avatar only.
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, full_name, role, avatar_url')
    .in('id', authorIds)
  const profileMap = new Map<string, RemarkAuthor>(
    ((profiles ?? []) as RemarkAuthor[]).map(p => [p.id, p])
  )
  return remarks.map(r => ({ ...r, author: profileMap.get(r.author_id) }))
}

/** Insert or update a remark for (student, title, author). */
export async function upsertRemark(
  studentId: string,
  reportCardTitle: string,
  authorId: string,
  remark: string,
): Promise<ReportCardRemark | null> {
  const trimmed = remark.trim()

  // Empty remark → delete instead of upsert.
  if (!trimmed) {
    await supabase
      .from('report_card_remarks')
      .delete()
      .eq('student_id', studentId)
      .eq('report_card_title', reportCardTitle)
      .eq('author_id', authorId)
    return null
  }

  const { data, error } = await supabase
    .from('report_card_remarks')
    .upsert({
      student_id: studentId,
      report_card_title: reportCardTitle,
      author_id: authorId,
      remark: trimmed,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'student_id,report_card_title,author_id' })
    .select()
    .single()

  if (error) {
    console.error('Failed to upsert remark:', error.message)
    return null
  }
  return data as ReportCardRemark
}

export async function deleteRemark(remarkId: string): Promise<boolean> {
  const { error } = await supabase
    .from('report_card_remarks')
    .delete()
    .eq('id', remarkId)
  if (error) {
    console.error('Failed to delete remark:', error.message)
    return false
  }
  return true
}

// ─── Class-wise Marks ─────────────────────────────────────────────────────────

export interface ClasswiseSubject {
  /** The column's key: the classroom's id, or for the classroom's assessments
   *  kept out of the overall, that id with OUTSIDE_OVERALL_SUFFIX — so a
   *  classroom with assessments on both sides has a column on each. */
  classroomId: string
  classroomTitle: string
  subject: string
  /** What the subject is marked out of in full — every assessment under this
   *  report card, whether or not a given student sat it. This is the column's
   *  own denominator; a student who missed one is reported against the smaller
   *  total they actually attempted. */
  maxMarks: number
  /** Distinct component names used across this subject's assessments, in the
   *  order they are marked in. Empty when none of them are split. */
  componentNames: string[]
  /** Full max per component name, on the same basis as `maxMarks`. */
  componentMax: Record<string, number>
  /** False for a lighter subject kept out of the overall: its column comes
   *  after the overall and adds nothing to it. */
  inOverall: boolean
}

/** Marks a class marks column as a classroom's assessments kept out of the
 *  overall (`ClasswiseSubject.classroomId`). */
export const OUTSIDE_OVERALL_SUFFIX = ':outside'

/** One component name's marks within a subject, rolled up across that
 *  subject's assessments — the same shape the student's card shows. */
export interface ClasswiseComponentTotal {
  name: string
  obtained: number
  max: number
}

export interface ClasswiseCellData {
  obtained: number
  max: number
  hasAnyMark: boolean
  components: ClasswiseComponentTotal[]
}

export interface ClasswiseMarksResult {
  students: UserProfile[]
  subjects: ClasswiseSubject[]
  /** cellData[studentId][classroomId] = aggregated marks for that student × subject */
  cellData: Record<string, Record<string, ClasswiseCellData>>
}

/** Returns distinct grade + section pairs that have at least one student profile. */
export async function fetchGradeSectionsWithStudents(): Promise<{ grade: number; section: string }[]> {
  if (gradeSectionCache) return gradeSectionCache

  // The RPC does the DISTINCT server-side (tens of rows instead of one row per
  // student). It runs as the caller, so RLS still decides what is visible.
  const { data, error } = await supabase.rpc('get_grade_sections_with_students')

  if (!error) {
    gradeSectionCache = ((data ?? []) as { grade: number; section: string }[])
      .map(r => ({ grade: Number(r.grade), section: r.section }))
    return gradeSectionCache
  }
  if (error.code !== 'PGRST202') {
    console.error('Failed to fetch grade/sections:', error.message)
    return []
  }

  // The RPC isn't deployed yet — fall back to de-duplicating client-side.
  const { data: rows, error: rowsError } = await supabase
    .from('profiles')
    .select('grade, section')
    .eq('role', 'student')
    .not('grade', 'is', null)
    .not('section', 'is', null)

  if (rowsError) {
    console.error('Failed to fetch grade/sections:', rowsError.message)
    return []
  }

  const seen = new Set<string>()
  const result: { grade: number; section: string }[] = []
  for (const p of rows ?? []) {
    const key = `${p.grade}-${p.section}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push({ grade: Number(p.grade), section: p.section as string })
    }
  }
  result.sort((a, b) => a.grade - b.grade || a.section.localeCompare(b.section))
  gradeSectionCache = result
  return result
}

/** A classroom's column heading in the class-wide matrix: its subject, or —
 *  for a classroom nobody gave a subject — its title without the grade and
 *  section it ends in ("Computer 2A" → "Computer"), since the matrix is
 *  already one grade-section. */
export function classwiseSubjectName(
  classroom: { title: string; subject: string | null },
  grade: number,
  section: string,
): string {
  const subject = classroom.subject?.trim()
  if (subject) return subject
  const title = classroom.title.trim()
  const escaped = section.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const stripped = title
    .replace(new RegExp(`(^|\\D)${grade}\\s*-?\\s*${escaped}$`, 'i'), '$1')
    .replace(/[\s\-–—·:,]+$/, '')
  return stripped || title
}

/** The most rows one select answers (PostgREST's max-rows). */
const SELECT_PAGE = 1000

/** Every row of a select, a page at a time, in a total order (the caller sorts
 *  by id) so pages neither overlap nor skip. Null when any page fails: a
 *  partial answer must not be mistaken for the whole. */
async function everyRow<T>(
  label: string,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[] | null> {
  const rows: T[] = []
  for (let from = 0; ; from += SELECT_PAGE) {
    const { data, error } = await page(from, from + SELECT_PAGE - 1)
    if (error) {
      console.error(`Failed to fetch ${label}:`, error.message)
      return null
    }
    const batch = (data ?? []) as T[]
    rows.push(...batch)
    if (batch.length < SELECT_PAGE) return rows
  }
}

/** Fetches the class-wide marks matrix for a given grade, section, and report card title.
 *  Students are pulled from profiles; subjects from the grade-section's classrooms.
 *
 *  A classroom counts whether or not it has a subject set — the student's own
 *  card goes by membership and never looked at the subject, so a subject-less
 *  classroom (Computer 2A, say) whose marks showed there went missing here. */
export async function fetchClasswiseMarks(
  grade: number,
  section: string,
  reportCardTitle: string,
): Promise<ClasswiseMarksResult> {
  const empty: ClasswiseMarksResult = { students: [], subjects: [], cellData: {} }
  const today = new Date().toISOString().split('T')[0]

  // 1 & 2. Students and their classrooms — independent queries, so in parallel.
  //         The matrix renders name/email/avatar only, so the student columns
  //         are listed out rather than selected with `*`.
  const [
    { data: studentData, error: stuErr },
    { data: classroomData, error: clsErr },
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, ...profile_emails(email), role, avatar_url, grade, section')
      .eq('role', 'student')
      .eq('grade', grade)
      .ilike('section', section)
      .order('full_name', { ascending: true }),
    supabase
      .from('classrooms')
      .select('id, title, subject, end_date')
      .or(classroomTeachesFilter(grade, section)),
  ])

  if (stuErr || !studentData || studentData.length === 0) return empty
  const students = studentData as UserProfile[]
  const studentIds = students.map(s => s.id)

  // Still running, checked here: the class filter above is already the `or`.
  const runningClassrooms = (classroomData ?? [])
    .filter((c: { end_date: string | null }) => !c.end_date || c.end_date >= today)
  if (clsErr || runningClassrooms.length === 0) return { ...empty, students }
  const classroomIds = runningClassrooms.map((c: { id: string }) => c.id)

  // 3. Assessments in those classrooms tagged with the selected report card title
  const { data: assessmentData, error: assErr } = await supabase
    .from('classroom_assessments')
    .select('*')
    .in('classroom_id', classroomIds)
    .eq('report_card_title', reportCardTitle)

  if (assErr || !assessmentData || assessmentData.length === 0) return { ...empty, students }
  const assessments = assessmentData as ClassroomAssessment[]
  const assessmentIds = assessments.map(a => a.id)

  // One column per classroom with an assessment under this title — two when
  // some of its assessments are kept out of the overall. Columns that count
  // come first, by subject; the lighter ones follow the overall.
  const columnOf = (a: ClassroomAssessment) =>
    a.in_overall === false ? a.classroom_id + OUTSIDE_OVERALL_SUFFIX : a.classroom_id
  const classroomById = new Map(
    (runningClassrooms as Array<{ id: string; title: string; subject: string | null }>).map(c => [c.id, c])
  )
  const columns = new Map<string, { id: string; title: string; subject: string; inOverall: boolean }>()
  for (const a of assessments) {
    const key = columnOf(a)
    const c = classroomById.get(a.classroom_id)
    if (columns.has(key) || !c) continue
    columns.set(key, { id: key, title: c.title, subject: classwiseSubjectName(c, grade, section), inOverall: a.in_overall !== false })
  }
  const classroomsInScope = [...columns.values()]
    .sort((a, b) => Number(b.inOverall) - Number(a.inOverall) || a.subject.localeCompare(b.subject))

  if (classroomsInScope.length === 0) return { ...empty, students }

  // Map assessmentId → column key for fast lookup
  const assessmentToClassroom = new Map<string, string>(
    assessments.map(a => [a.id, columnOf(a)])
  )

  // 4. The marks themselves, plus the component breakdown behind them. All
  //    three key off the assessment ids, so they go out together.
  //    Read a page at a time: a select answers at most 1,000 rows, and a class
  //    of 60 with six subjects and three assessments each has 1,080 marks (more
  //    again by component). Read in one go, the rows past the first thousand
  //    were dropped and those students' totals came out short.
  const [markData, componentsByAssessment, componentMarkData] = await Promise.all([
    everyRow<AssessmentMark>('class marks', (from, to) => supabase
      .from('classroom_assessment_marks')
      .select('*')
      .in('assessment_id', assessmentIds)
      .in('student_id', studentIds)
      .order('id', { ascending: true })
      .range(from, to)),
    fetchAssessmentComponents(assessmentIds),
    everyRow<AssessmentComponentMark>('class component marks', (from, to) => supabase
      .from('classroom_assessment_component_marks')
      .select('*, classroom_assessment_components!inner(assessment_id)')
      .in('classroom_assessment_components.assessment_id', assessmentIds)
      .in('student_id', studentIds)
      .order('id', { ascending: true })
      .range(from, to)),
  ])
  // A matrix with some marks missing reads as real totals; show none instead.
  if (!markData || !componentMarkData) return { ...empty, students }

  /** An assessment reported at a conversion total contributes at that scale,
   *  not the one it was marked at — and so do its components, by the same
   *  factor, so the parts still add up to the whole. */
  const scaleOf = (assessment: ClassroomAssessment): number => {
    const conversion = assessment.conversion_total
    const rawMax = Number(assessment.max_marks)
    if (conversion == null || rawMax <= 0) return 1
    return Number(conversion) / rawMax
  }
  const assessmentById = new Map(assessments.map(a => [a.id, a]))

  const blankCell = (): ClasswiseCellData => ({ obtained: 0, max: 0, hasAnyMark: false, components: [] })
  const cellData: Record<string, Record<string, ClasswiseCellData>> = {}
  const cellFor = (studentId: string, classroomId: string): ClasswiseCellData => {
    const forStudent = cellData[studentId] ?? (cellData[studentId] = {})
    return forStudent[classroomId] ?? (forStudent[classroomId] = blankCell())
  }

  // 5a. Totals.
  for (const mark of markData) {
    const assessment = assessmentById.get(mark.assessment_id)
    const classroomId = assessmentToClassroom.get(mark.assessment_id)
    if (!assessment || !classroomId || mark.marks == null) continue

    const scale = scaleOf(assessment)
    const cell = cellFor(mark.student_id, classroomId)
    cell.obtained += Number(mark.marks) * scale
    cell.max += Number(mark.max_marks) * scale
    cell.hasAnyMark = true
  }

  // 5b. The component roll-up, by name, within each subject. Components are
  //     matched by name so "Lab" across three unit tests reads as one figure,
  //     exactly as it does on the student's own report card.
  const componentById = new Map<string, AssessmentComponent>()
  const componentNamesBySubject = new Map<string, string[]>()
  const componentMaxBySubject = new Map<string, Record<string, number>>()
  for (const [assessmentId, list] of Object.entries(componentsByAssessment)) {
    const classroomId = assessmentToClassroom.get(assessmentId)
    const assessment = assessmentById.get(assessmentId)
    for (const c of list) {
      componentById.set(c.id, c)
      if (!classroomId || !assessment) continue
      const names = componentNamesBySubject.get(classroomId) ?? []
      if (!names.includes(c.name)) names.push(c.name)
      componentNamesBySubject.set(classroomId, names)
      const maxes = componentMaxBySubject.get(classroomId) ?? {}
      maxes[c.name] = (maxes[c.name] ?? 0) + Number(c.max_marks) * scaleOf(assessment)
      componentMaxBySubject.set(classroomId, maxes)
    }
  }

  // Each subject's full denominator, from the assessments themselves rather
  // than from anybody's marks.
  const subjectMax = new Map<string, number>()
  for (const a of assessments) {
    const effective = Number(a.conversion_total ?? a.max_marks)
    subjectMax.set(columnOf(a), (subjectMax.get(columnOf(a)) ?? 0) + effective)
  }

  for (const row of componentMarkData) {
    const component = componentById.get(row.component_id)
    if (!component || row.is_absent || row.marks == null) continue
    const assessment = assessmentById.get(component.assessment_id)
    const classroomId = assessmentToClassroom.get(component.assessment_id)
    if (!assessment || !classroomId) continue

    const scale = scaleOf(assessment)
    const cell = cellFor(row.student_id, classroomId)
    const existing = cell.components.find(c => c.name === component.name)
    const target = existing ?? { name: component.name, obtained: 0, max: 0 }
    target.obtained += Number(row.marks) * scale
    target.max += Number(component.max_marks) * scale
    if (!existing) cell.components.push(target)
  }

  // Scaling can leave long tails behind (a /100 test reported out of 30 puts
  // thirds into every figure), so each is rounded once, here, rather than at
  // each of the places that renders it.
  const round2 = (n: number) => Math.round(n * 100) / 100
  for (const byClassroom of Object.values(cellData)) {
    for (const cell of Object.values(byClassroom)) {
      cell.obtained = round2(cell.obtained)
      cell.max = round2(cell.max)
      for (const c of cell.components) {
        c.obtained = round2(c.obtained)
        c.max = round2(c.max)
      }
    }
  }

  const subjects: ClasswiseSubject[] = classroomsInScope.map(c => {
    const maxes = componentMaxBySubject.get(c.id) ?? {}
    for (const name of Object.keys(maxes)) maxes[name] = round2(maxes[name])
    return {
      classroomId: c.id,
      classroomTitle: c.title,
      subject: c.subject,
      maxMarks: round2(subjectMax.get(c.id) ?? 0),
      componentNames: componentNamesBySubject.get(c.id) ?? [],
      componentMax: maxes,
      inOverall: c.inOverall,
    }
  })

  // Keep every cell's components in the subject's own order, so a column reads
  // down consistently even where a student is missing one of them.
  for (const subject of subjects) {
    if (subject.componentNames.length === 0) continue
    for (const byClassroom of Object.values(cellData)) {
      const cell = byClassroom[subject.classroomId]
      if (!cell) continue
      cell.components.sort(
        (a, b) => subject.componentNames.indexOf(a.name) - subject.componentNames.indexOf(b.name)
      )
    }
  }

  return { students, subjects, cellData }
}

// ── Classroom manager, a page at a time ──────────────────────────────────────

export interface ClassroomPageRow {
  classroom: ClassroomWithDetails
  closed: boolean
}

export interface ClassroomPage {
  rows: ClassroomPageRow[]
  activeTotal: number
  closedTotal: number
  total: number
}

/**
 * One page of the admin classroom manager: active classrooms first (newest
 * first), then closed ones, each already carrying its member count and the
 * size of both bands.
 *
 * Deliberately an RPC rather than a PostgREST query. Splitting active from
 * closed needs an ordering over `end_date < today`, which is not a column, and
 * the member counts and band totals would each be another round trip. This is
 * one. See supabase-migrations/admin_manager_paging.sql.
 */
export async function fetchClassroomManagerPage(
  search: string,
  offset: number,
  limit: number,
): Promise<ClassroomPage> {
  const { data, error } = await supabase.rpc('classroom_manager_page', {
    p_search: search.trim(),
    p_limit: limit,
    p_offset: offset,
  })
  if (error) {
    console.error('fetchClassroomManagerPage error:', error.message)
    return { rows: [], activeTotal: 0, closedTotal: 0, total: 0 }
  }
  const raw = (data ?? []) as {
    classroom: Classroom
    member_count: number
    student_count: number
    is_closed: boolean
    active_total: number
    closed_total: number
  }[]
  const activeTotal = raw[0]?.active_total ?? 0
  const closedTotal = raw[0]?.closed_total ?? 0
  return {
    rows: raw.map(r => ({
      classroom: { ...r.classroom, members: [], member_count: r.member_count, student_count: r.student_count ?? 0 },
      closed: r.is_closed,
    })),
    activeTotal,
    closedTotal,
    total: activeTotal + closedTotal,
  }
}

/** How a classroom member sorts in a member list (src/lib/memberOrder.ts):
 *  by the person's own role, since a smart board or a coordinator joins at
 *  teacher level and its membership role says nothing about what it is. */
export function describeClassroomMember(m: ClassroomMember): OrderedMember {
  return { role: m.user?.role ?? m.role, name: m.user?.full_name ?? '', rollNo: m.roll_no }
}
