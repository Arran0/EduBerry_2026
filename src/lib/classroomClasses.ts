import { gradeShortLabel, parseGradeInput } from './grades'

// ============================================
// The classes a classroom teaches
// --------------------------------------------
// Every classroom has a main class (classrooms.grade + section, required) and
// may teach more: classrooms.extra_classes, one key per class, e.g.
// Computer 2A–2D is one classroom with grade 2, section A and extra classes
// ['2-B', '2-C', '2-D']. Class marks, report card titles and a student's
// report card treat it as part of each (supabase-migrations/classroom_more_classes.sql).
// ============================================

/** A class's key: '10-A', or '-2-B' for LKG B (pre-primary grades are negative). */
export function classKey(grade: number, section: string): string {
  return `${grade}-${section.trim().toUpperCase()}`
}

/** The grade and section behind a key, or null for one that isn't. */
export function parseClassKey(key: string): { grade: number; section: string } | null {
  const m = /^(-?\d+)-([A-Z]+)$/.exec(key)
  return m ? { grade: Number(m[1]), section: m[2] } : null
}

/** '10A', 'LKG B' — how a class reads in a list. */
export function classKeyLabel(key: string): string {
  const c = parseClassKey(key)
  if (!c) return key
  return c.grade >= 1 ? `${c.grade}${c.section}` : `${gradeShortLabel(c.grade)} ${c.section}`
}

/**
 * Classes typed as a list — "2B, 2C, 2-D, LKG A" — as keys, with what could
 * not be read. A grade is a number 1–12 or Pre-KG/LKG/UKG; a section, letters.
 */
export function parseClassList(text: string): { keys: string[]; bad: string[] } {
  const keys: string[] = []
  const bad: string[] = []
  for (const raw of text.split(/[,;\n]+/)) {
    const token = raw.trim()
    if (!token) continue
    // "LKG A" / "10-AB" split at the gap; "2B" / "UKGB" take the last letter.
    const m = /^(.+?)[\s-]+([A-Za-z]+)$/.exec(token) ?? /^(.+?)([A-Za-z])$/.exec(token)
    const grade = m && m[1] ? parseGradeInput(/^\d+$/.test(m[1]) ? Number(m[1]) : m[1]) : undefined
    if (!m || grade === undefined) { bad.push(token); continue }
    const key = classKey(grade, m[2])
    if (!keys.includes(key)) keys.push(key)
  }
  return { keys, bad }
}

interface ClassroomClasses {
  grade: number | null
  section: string | null
  extra_classes?: string[] | null
}

/** Every class the classroom teaches, its main class first. */
export function classroomClassKeys(c: ClassroomClasses): string[] {
  const main = c.grade != null && c.section?.trim() ? [classKey(c.grade, c.section)] : []
  return [...main, ...(c.extra_classes ?? []).filter(k => !main.includes(k))]
}

/** Whether the classroom teaches that class. */
export function classroomTeaches(c: ClassroomClasses, grade: number, section: string): boolean {
  return classroomClassKeys(c).includes(classKey(grade, section))
}

/** A PostgREST `or` filter for the classrooms that teach a class, by their
 *  main class or one of their extra classes. */
export function classroomTeachesFilter(grade: number, section: string): string {
  const s = section.trim().toUpperCase()
  return `and(grade.eq.${grade},section.ilike.${s}),extra_classes.cs.{${classKey(grade, s)}}`
}
