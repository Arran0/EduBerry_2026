// Online exams on a student's school work calendar (src/lib/exam.ts,
// calendarExamOf): the day each sits on, when it counts as done, and where a
// tap goes.
import { describe, expect, it } from 'vitest'
import { calendarExamOf, examPhase, type ExamStudentSummary, type ExamSubmission } from '@/lib/exam'

const NOW = new Date('2026-12-15T10:00:00+05:30').getTime()

function summary(over: Partial<ExamStudentSummary>, submission: Partial<ExamSubmission> | null = null): ExamStudentSummary {
  const exam = {
    id: 'ex-1', title: 'Maths 10A Weekly Test', description: null, subject: 'Mathematics', grade: 10,
    created_by: 't-1', duration_minutes: 45, start_at: null, end_at: null, due_at: null,
    exam_mode: 'online', total_marks: 20, is_pyq: false, results_published: false,
    immediate_results: false, auto_close_at: null, is_closed: false, closed_at: null,
    created_at: '', updated_at: '',
    ...over,
  } as ExamStudentSummary
  return {
    ...exam,
    submission: submission ? { id: 'sub-1', exam_id: exam.id, student_id: 's-1', started_at: null, submitted_at: null,
      status: 'in_progress', is_absent: false, auto_score: null, manual_score: null, total_score: null,
      max_score: null, graded_by: null, graded_at: null, created_at: '', updated_at: '', ...submission } : null,
    phase: examPhase(exam, NOW),
    canReview: false,
  }
}

describe('calendarExamOf', () => {
  it('sits on its deadline, the earlier of due and end', () => {
    const e = calendarExamOf(summary({
      start_at: '2026-12-16T09:00:00+05:30', end_at: '2026-12-18T17:00:00+05:30', due_at: '2026-12-17T17:00:00+05:30',
    }))
    expect(new Date(e.dueAt!).getTime()).toBe(new Date('2026-12-17T17:00:00+05:30').getTime())
  })

  it('falls back to when it opens, and to no date at all', () => {
    expect(calendarExamOf(summary({ start_at: '2026-12-16T09:00:00+05:30' })).dueAt).toBe('2026-12-16T09:00:00+05:30')
    expect(calendarExamOf(summary({})).dueAt).toBeNull()
  })

  it('goes straight into the attempt while it can be taken', () => {
    const open = calendarExamOf(summary({ end_at: '2026-12-15T17:00:00+05:30' }))
    expect(open).toMatchObject({ done: false, missed: false, href: '/more/exam/ex-1/take' })
  })

  it('is not done for an attempt only started', () => {
    const started = calendarExamOf(summary({ end_at: '2026-12-15T17:00:00+05:30' }, { started_at: '2026-12-15T09:30:00+05:30' }))
    expect(started.done).toBe(false)
    expect(started.href).toBe('/more/exam/ex-1/take')
  })

  it('is done once handed in, and then opens the exam page', () => {
    const handedIn = calendarExamOf(summary(
      { end_at: '2026-12-15T17:00:00+05:30' },
      { submitted_at: '2026-12-15T09:50:00+05:30', status: 'submitted' },
    ))
    expect(handedIn).toMatchObject({ done: true, missed: false, href: '/more/exam/ex-1' })
  })

  it('is missed when the deadline passed with nothing handed in, or the student was marked absent', () => {
    expect(calendarExamOf(summary({ end_at: '2026-12-14T17:00:00+05:30' }))).toMatchObject({ done: false, missed: true, href: '/more/exam/ex-1' })
    const absent = calendarExamOf(summary(
      { end_at: '2026-12-14T17:00:00+05:30' },
      { submitted_at: '2026-12-14T09:00:00+05:30', is_absent: true },
    ))
    expect(absent).toMatchObject({ done: false, missed: true })
  })
})
