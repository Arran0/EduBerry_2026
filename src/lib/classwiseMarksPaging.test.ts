// The class marks matrix for a big class. The router answers a select with at
// most 1,000 rows (PostgREST max-rows), and a class of 60
// with six subjects and three assessments each has 1,080 marks: read in one go,
// the last students' marks were cut off and their totals came out short on the
// screen and in the exported workbook. fetchClasswiseMarks must read every row.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const CAP = 1000

type Row = Record<string, unknown>
let tables: Record<string, Row[]> = {}
/** Tables whose select fails, to check a failed read is not shown as "no marks". */
let failing = new Set<string>()

/** The few PostgREST filters fetchClasswiseMarks uses, over in-memory rows,
 *  answering at most CAP rows per request as the router does. */
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let from = 0
  let to = CAP - 1
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => { if (!col.includes('.')) filters.push(r => r[col] === v); return q },
    ilike: (col: string, v: string) => { filters.push(r => String(r[col]).toLowerCase() === v.toLowerCase()); return q },
    in: (col: string, vs: unknown[]) => { if (!col.includes('.')) filters.push(r => vs.includes(r[col])); return q },
    not: () => q,
    or: () => q,
    order: () => q,
    range: (a: number, b: number) => { from = a; to = Math.min(b, a + CAP - 1); return q },
    then: (resolve: (v: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
      if (failing.has(table)) return Promise.resolve({ data: null, error: { message: 'boom' } }).then(resolve)
      const rows = (tables[table] ?? []).filter(r => filters.every(f => f(r)))
      return Promise.resolve({ data: rows.slice(from, to + 1), error: null }).then(resolve)
    },
  }
  return q
}

vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => query(table) } }))

const { fetchClasswiseMarks } = await import('@/lib/classrooms')

const SUBJECTS = ['English', 'Hindi', 'Maths', 'Science', 'Social', 'Tamil']
const pad = (n: number) => String(n).padStart(4, '0')

function school(studentCount: number, assessmentsPerSubject: number, components = false) {
  const profiles = Array.from({ length: studentCount }, (_, i) => ({
    id: `s${pad(i)}`, full_name: `Student${pad(i)}`, role: 'student', grade: 9, section: 'A',
  }))
  const classrooms = SUBJECTS.map((subject, i) => ({ id: `c${i}`, title: `${subject} 9A`, subject, grade: 9, section: 'A', end_date: null }))
  const assessments: Row[] = []
  const marks: Row[] = []
  const comps: Row[] = []
  const compMarks: Row[] = []
  for (const c of classrooms) {
    for (let a = 0; a < assessmentsPerSubject; a++) {
      const id = `${c.id}-a${a}`
      assessments.push({ id, classroom_id: c.id, report_card_title: 'Term 1', max_marks: 50, conversion_total: null })
      if (components) {
        comps.push({ id: `${id}-th`, assessment_id: id, name: 'Theory', max_marks: 30, position: 0 })
        comps.push({ id: `${id}-pr`, assessment_id: id, name: 'Practical', max_marks: 20, position: 1 })
      }
      for (const p of profiles) {
        marks.push({ id: `${id}-${p.id}`, assessment_id: id, student_id: p.id, marks: 40, max_marks: 50, is_absent: false })
        if (components) {
          compMarks.push({ id: `${id}-th-${p.id}`, component_id: `${id}-th`, student_id: p.id, marks: 25, is_absent: false })
          compMarks.push({ id: `${id}-pr-${p.id}`, component_id: `${id}-pr`, student_id: p.id, marks: 15, is_absent: false })
        }
      }
    }
  }
  tables = {
    profiles, classrooms,
    classroom_assessments: assessments,
    classroom_assessment_marks: marks,
    classroom_assessment_components: comps,
    classroom_assessment_component_marks: compMarks,
  }
  return { profiles, classrooms, marks, compMarks }
}

beforeEach(() => { failing = new Set() })

describe('fetchClasswiseMarks for a class with more than 1,000 marks', () => {
  it('gives every one of 60 students every subject total', async () => {
    const { profiles, classrooms, marks } = school(60, 3)
    expect(marks.length).toBeGreaterThan(CAP) // 1,080

    const result = await fetchClasswiseMarks(9, 'A', 'Term 1')
    expect(result.students).toHaveLength(60)
    expect(result.subjects).toHaveLength(6)
    const short: string[] = []
    for (const p of profiles) {
      for (const c of classrooms) {
        const cell = result.cellData[p.id]?.[c.id]
        if (!cell || cell.obtained !== 120 || cell.max !== 150) short.push(`${p.id}/${c.id}`)
      }
    }
    expect(short).toEqual([])
  })

  it('gives every student every component figure', async () => {
    const { profiles, classrooms, compMarks } = school(60, 3, true)
    expect(compMarks.length).toBeGreaterThan(2 * CAP) // 2,160

    const result = await fetchClasswiseMarks(9, 'A', 'Term 1')
    const short: string[] = []
    for (const p of profiles) {
      for (const c of classrooms) {
        const parts = result.cellData[p.id]?.[c.id]?.components ?? []
        const theory = parts.find(x => x.name === 'Theory')
        const practical = parts.find(x => x.name === 'Practical')
        if (theory?.obtained !== 75 || theory.max !== 90 || practical?.obtained !== 45 || practical.max !== 60) short.push(`${p.id}/${c.id}`)
      }
    }
    expect(short).toEqual([])
  })

  it('a small class is unchanged', async () => {
    const { profiles, classrooms } = school(30, 2)
    const result = await fetchClasswiseMarks(9, 'A', 'Term 1')
    for (const p of profiles) for (const c of classrooms) {
      expect(result.cellData[p.id]![c.id]).toMatchObject({ obtained: 80, max: 100, hasAnyMark: true })
    }
  })

  it('shows no matrix, rather than one with marks missing, when the marks could not be read', async () => {
    school(30, 2)
    failing = new Set(['classroom_assessment_marks'])
    const result = await fetchClasswiseMarks(9, 'A', 'Term 1')
    expect(result.students).toHaveLength(30)
    expect(result.subjects).toEqual([])
    expect(result.cellData).toEqual({})
  })
})
