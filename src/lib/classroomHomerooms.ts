import { supabase } from './supabase'
import {
  AcademicYearRow, deriveYearCode, listAcademicYears, normalizeYearCode, yearForDate,
} from './academicYear'

// ============================================
// Classrooms and homerooms meet only within one academic year
// --------------------------------------------
// A classroom takes students, a smart board and a class teacher from the
// homerooms of its classes. It takes them only from homerooms of its own
// academic year, so a 2027-28 classroom made in March never pulls in the
// 2026-27 class, and a homeroom's new class teacher joins only that year's
// classrooms. A classroom's year is the session holding its start date; a
// homeroom's is its stored session (academic_year_id), else its year text.
// ============================================

let yearsPromise: Promise<AcademicYearRow[]> | null = null

/** The stored sessions, read once per page load. */
export function loadAcademicYears(): Promise<AcademicYearRow[]> {
  yearsPromise ??= listAcademicYears().catch(err => {
    console.error('loadAcademicYears failed:', err)
    yearsPromise = null
    return []
  })
  return yearsPromise
}

/** The academic year a classroom runs in, e.g. '2026-27', or null without a start date. */
export function classroomYearCode(startDate: string | null | undefined, years: AcademicYearRow[]): string | null {
  if (!startDate) return null
  return yearForDate(years, startDate)?.code ?? deriveYearCode(startDate)
}

/** A homeroom's academic year: its stored session wins over its year text. */
export function homeroomYearCode(
  h: { academic_year?: string | null; academic_year_id?: string | null },
  years: AcademicYearRow[],
): string | null {
  const stored = h.academic_year_id ? years.find(y => y.id === h.academic_year_id) : undefined
  return stored?.code ?? normalizeYearCode(h.academic_year ?? null)
}

/** A PostgREST `or` filter for the homerooms of one academic year. */
export function homeroomsOfYearFilter(yearCode: string, years: AcademicYearRow[]): string {
  const stored = years.find(y => y.code === yearCode)
  const byText = `and(academic_year_id.is.null,academic_year.eq.${yearCode})`
  return stored ? `academic_year_id.eq.${stored.id},${byText}` : byText
}

/** The session running today: the active one, else the one holding today. */
export function currentYearCode(years: AcademicYearRow[], today = new Date().toISOString().slice(0, 10)): string {
  return years.find(y => y.is_active)?.code ?? yearForDate(years, today)?.code ?? deriveYearCode(today)
}

/**
 * The students of a class in one academic year: the members of that year's
 * homerooms for the class and, for the year running now, the students whose
 * profile names the class (a student not yet put in a homeroom).
 */
export async function fetchClassStudentIds(grade: number, section: string, yearCode: string): Promise<string[]> {
  const years = await loadAcademicYears()
  const [homeroomRes, profileRes] = await Promise.all([
    supabase
      .from('homerooms')
      .select('homeroom_members(student_id)')
      .eq('grade', grade)
      .ilike('section', section)
      .or(homeroomsOfYearFilter(yearCode, years)),
    yearCode === currentYearCode(years)
      ? supabase.from('profiles').select('id').eq('role', 'student').eq('grade', grade).ilike('section', section)
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
  ])
  if (homeroomRes.error) console.error('fetchClassStudentIds homerooms error:', homeroomRes.error)
  if (profileRes.error) console.error('fetchClassStudentIds profiles error:', profileRes.error)

  const ids = new Set<string>()
  for (const h of (homeroomRes.data ?? []) as { homeroom_members: { student_id: string }[] | null }[]) {
    for (const m of h.homeroom_members ?? []) ids.add(m.student_id)
  }
  for (const p of (profileRes.data ?? []) as { id: string }[]) ids.add(p.id)
  return [...ids]
}
