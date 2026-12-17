// ============================================================================
// Cutoffs apply from the date they are set (supabase-migrations/
// attendance_cutoff_history.sql, ported from EdZee 0027). The database decides
// which cutoff scored a day; these check that the screens and payroll ask it
// rather than re-deciding, that a save carries its start and the rules the
// admin was looking at, that a refusal comes back with its reason, and the
// "Marked by" line under a register.
// ============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest'

/** Every RPC the code under test made, with its arguments. */
let calls: { name: string; args: Record<string, unknown> | undefined }[] = []
/** What each RPC resolves to, by name. */
let results: Record<string, { data: unknown; error: unknown }> = {}

vi.mock('./supabase', () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args })
      return results[name] ?? { data: null, error: null }
    },
  },
}))

const {
  shiftDay, defaultRuleStart, saveDayTimings, saveAttendanceConfig, fetchCutoffsFor, fetchAttendanceTimingDeltas,
  fetchEffectiveCutoffsForStaff, fetchAttendanceConfig, describeRegisterMark,
} = await import('./attendance')

beforeEach(() => {
  calls = []
  results = {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the start of a cutoff change', () => {
  it('moves by calendar days across a month and a year', () => {
    expect(shiftDay('2026-12-17', 1)).toBe('2026-12-18')
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDay('2026-12-17', 7)).toBe('2026-12-24')
  })

  it('is tomorrow unless the admin picks another day', () => {
    expect(defaultRuleStart('2026-12-17')).toBe('2026-12-18')
    expect(defaultRuleStart('2027-02-28')).toBe('2027-03-01')
  })
})

describe('saving a cutoff', () => {
  it('sends one scope, its start and the rules the screen showed', async () => {
    const res = await saveDayTimings(
      { type: 'weekday', weekday: 6 },
      [{ label: 'Office', is_default: false, late_cutoff: '09:30', checkout_cutoff: '13:00', staff_ids: ['s1'] }],
      { from: '2026-12-18', expected: ['r1', 'r2'] },
    )
    expect(res).toEqual({ ok: true })
    expect(calls).toEqual([{
      name: 'attendance_save_day_timings',
      args: {
        p_scope_type: 'weekday', p_scope_date: null, p_scope_weekday: 6,
        p_groups: [{ label: 'Office', is_default: false, late_cutoff: '09:30', checkout_cutoff: '13:00', staff_ids: ['s1'] }],
        p_from: '2026-12-18', p_expected: ['r1', 'r2'],
      },
    }])
  })

  it('a one-date rule names its date and leaves the start to the database', async () => {
    await saveDayTimings({ type: 'date', date: '2026-12-20' }, [])
    expect(calls[0].args).toMatchObject({ p_scope_type: 'date', p_scope_date: '2026-12-20', p_scope_weekday: null, p_from: null, p_expected: null })
  })

  it('a clash comes back with the database’s words and its reason', async () => {
    results.attendance_save_day_timings = {
      data: null,
      error: { message: 'Cutoff clash: Bala is in two team rules for this day with different cutoffs (A and B). Choose which one applies to them.', hint: 'cutoff_clash' },
    }
    const res = await saveDayTimings({ type: 'weekday', weekday: 1 }, [])
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('cutoff_clash')
    expect(res.error).toMatch(/^Cutoff clash: Bala/)
  })

  it('school-wide cutoffs go to the history function with their start', async () => {
    results.attendance_set_school_cutoffs = { data: null, error: { message: 'A cutoff starts today or later.', hint: 'cutoff_past_start' } }
    const refused = await saveAttendanceConfig({ late_cutoff: '09:00', checkout_cutoff: '16:00' }, '2026-12-01')
    expect(refused).toMatchObject({ ok: false, reason: 'cutoff_past_start' })
    expect(calls[0]).toEqual({ name: 'attendance_set_school_cutoffs', args: { p_late: '09:00', p_checkout: '16:00', p_from: '2026-12-01' } })
  })
})

describe('the cutoff in force on a day', () => {
  it('reads today’s school-wide cutoffs from their history', async () => {
    results.attendance_school_cutoffs_on = { data: [{ late_cutoff: '08:45:00', checkout_cutoff: '17:15:00' }], error: null }
    expect(await fetchAttendanceConfig()).toEqual({ late_cutoff: '08:45', checkout_cutoff: '17:15' })
  })

  it('asks the database once for many people and days, keyed person|day', async () => {
    results.attendance_cutoffs_for = {
      data: [
        { staff_id: 'a', date: '2026-12-10', late_cutoff: '08:45:00', checkout_cutoff: '17:15:00' },
        { staff_id: 'a', date: '2026-12-18', late_cutoff: '09:00:00', checkout_cutoff: '16:00:00' },
      ],
      error: null,
    }
    const map = await fetchCutoffsFor([{ staffId: 'a', date: '2026-12-10' }, { staffId: 'a', date: '2026-12-18' }])
    expect(calls).toHaveLength(1)
    expect(calls[0].args).toEqual({ p_staff_ids: ['a', 'a'], p_dates: ['2026-12-10', '2026-12-18'] })
    expect(map.get('a|2026-12-10')?.late_cutoff).toBe('08:45:00')
    expect(map.get('a|2026-12-18')?.late_cutoff).toBe('09:00:00')
  })

  it('one person’s day is the same answer', async () => {
    results.attendance_cutoffs_for = { data: [{ staff_id: 'a', date: '2026-12-10', late_cutoff: '10:00:00', checkout_cutoff: null }], error: null }
    expect(await fetchEffectiveCutoffsForStaff('2026-12-10', 'a')).toEqual({ late_cutoff: '10:00:00', checkout_cutoff: null })
  })

  it('payroll measures lateness against the cutoff of that day, not today’s', async () => {
    // 9:15 IST on both days: 30 minutes late under the old 08:45, 15 under the 09:00 that started on the 18th.
    results.attendance_timezone = { data: 'Asia/Kolkata', error: null }
    results.attendance_cutoffs_for = {
      data: [
        { staff_id: 'a', date: '2026-12-10', late_cutoff: '08:45:00', checkout_cutoff: '17:15:00' },
        { staff_id: 'a', date: '2026-12-18', late_cutoff: '09:00:00', checkout_cutoff: '16:00:00' },
      ],
      error: null,
    }
    const deltas = await fetchAttendanceTimingDeltas([
      { staff_id: 'a', date: '2026-12-10', status: 'late', check_in_time: '2026-12-10T03:45:00Z', check_out_time: null },
      { staff_id: 'a', date: '2026-12-18', status: 'late', check_in_time: '2026-12-18T03:45:00Z', check_out_time: null },
      { staff_id: 'a', date: '2026-12-11', status: 'present', check_in_time: '2026-12-11T03:00:00Z', check_out_time: null },
    ])
    expect(deltas.get('a|2026-12-10')).toEqual({ lateByMinutes: 30, earlyByMinutes: 0 })
    expect(deltas.get('a|2026-12-18')).toEqual({ lateByMinutes: 15, earlyByMinutes: 0 })
    expect(deltas.has('a|2026-12-11')).toBe(false)
    // Only the late and half days are asked about.
    expect(calls.find(c => c.name === 'attendance_cutoffs_for')?.args).toEqual({ p_staff_ids: ['a', 'a'], p_dates: ['2026-12-10', '2026-12-18'] })
  })
})

describe('who marked a register', () => {
  const base = {
    homeroom_id: 'h', marks: 0, last_by: null, last_by_name: null, last_by_role: null, last_at: null,
    edited: false, first_by_name: null, class_teacher_id: 't', class_teacher_name: 'Chitra',
  }

  it('names the class teacher while nobody has marked the day', () => {
    expect(describeRegisterMark(base)).toEqual({ marked: false, text: 'Not marked yet · class teacher Chitra' })
    expect(describeRegisterMark({ ...base, class_teacher_name: null })).toEqual({ marked: false, text: 'Not marked yet' })
  })

  it('names the last marker and the time in the school’s zone', () => {
    const m = { ...base, marks: 32, last_by: 'b', last_by_name: 'Bala', last_at: '2026-12-17T03:42:00Z', first_by_name: 'Bala' }
    const { marked, text } = describeRegisterMark(m, 'Asia/Kolkata')
    expect(marked).toBe(true)
    expect(text).toMatch(/^Marked by Bala, 9:12\s?am$/i)
  })

  it('says edited once someone else changed it', () => {
    const m = { ...base, marks: 32, last_by: 'b', last_by_name: 'Bala', last_at: null, edited: true, first_by_name: 'Chitra' }
    expect(describeRegisterMark(m).text).toBe('Marked by Bala · edited')
  })
})
