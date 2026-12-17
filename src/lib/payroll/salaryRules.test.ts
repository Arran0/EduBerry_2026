// ============================================================================
// The salary rules (P5, 9 Dec 2026), run through both calculators.
//
// EduBerry has two: the Salary module (`computeStaffAttendanceStats` +
// `computePayrollRow` in src/lib/payroll.ts) and the Payroll engine
// (`calcAttendance` in src/lib/payroll/engine/attendance.ts). Every case below
// runs through both and must give the same loss of pay:
//   • a half day is half a leave in the one leave pool, using the free leave;
//   • a day is charged once, never as both late and a half day.
// ============================================================================

import { describe, it, expect } from 'vitest'
import type { StaffAttendanceRecord, StaffAttendanceStatus } from '@/lib/attendance'
import {
  computeStaffAttendanceStats, computePayrollRow, chargeForDay, calcLopDays, mergeCalibration,
  DEFAULT_PAYROLL_CALIBRATION, type PayrollCalibration,
} from '@/lib/payroll'
import { calcAttendance } from '@/lib/payroll/engine/attendance'
import { BUILTIN_POLICY } from '@/lib/payroll/engine/resolvePolicy'
import type { EngineAttendanceDay, PayrollPolicy } from '@/lib/payroll/engine/types'
import { employee, calendar } from './__fixtures__'

const STAFF = 'emp-1'
const DAYS = 30 // June 2026

type Mark = { day: number; status: StaffAttendanceStatus; lateBy?: number }

interface Case {
  name: string
  leaveFree: number
  lateFree?: number
  marks: Mark[]
  /** Loss of pay in days, the same from both calculators. */
  lop: number
}

const date = (d: number) => `2026-06-${String(d).padStart(2, '0')}`

/** Working days in June 2026 that are not Sundays, so the engine's week-off never hides a mark. */
const WEEKDAYS = Array.from({ length: DAYS }, (_, i) => i + 1).filter(d => new Date(Date.UTC(2026, 5, d)).getUTCDay() !== 0)
const wd = (n: number) => WEEKDAYS[n]

const CASES: Case[] = [
  {
    name: '4 half days with 2 free leaves → no loss of pay',
    leaveFree: 2,
    marks: [0, 1, 2, 3].map(i => ({ day: wd(i), status: 'half_day' as const })),
    lop: 0,
  },
  {
    name: '1 leave and 1 half day with 1 free → 0.5 day',
    leaveFree: 1,
    marks: [{ day: wd(0), status: 'absent' }, { day: wd(1), status: 'half_day' }],
    lop: 0.5,
  },
  {
    name: 'late in the morning and early out the same day → one charge, as a half day',
    leaveFree: 0, lateFree: 0,
    // The punch (school migration 0016) turns the late morning into half_day.
    marks: [{ day: wd(0), status: 'half_day', lateBy: 25 }],
    lop: 0.5,
  },
  {
    name: 'leave only: 3 absences with 1 free → 2 days, as before',
    leaveFree: 1,
    marks: [0, 1, 2].map(i => ({ day: wd(i), status: 'absent' as const })),
    lop: 2,
  },
  {
    name: 'late only: 5 lates with 3 free at half a day each → 1 day, as before',
    leaveFree: 1, lateFree: 3,
    marks: [0, 1, 2, 3, 4].map(i => ({ day: wd(i), status: 'late' as const, lateBy: 15 })),
    lop: 1,
  },
  {
    name: '2 leaves and 3 half days with 2 free → 1.5 days',
    leaveFree: 2,
    marks: [
      { day: wd(0), status: 'half_day' }, { day: wd(1), status: 'absent' }, { day: wd(2), status: 'half_day' },
      { day: wd(3), status: 'absent' }, { day: wd(4), status: 'half_day' },
    ],
    lop: 1.5,
  },
]

function calibrationFor(c: Case): PayrollCalibration {
  return {
    ...DEFAULT_PAYROLL_CALIBRATION,
    lop: {
      ...DEFAULT_PAYROLL_CALIBRATION.lop,
      leave: { free_count: c.leaveFree, tiers: [{ count: null, lop_days_each: 1 }] },
      late: { free_count: c.lateFree ?? 3, tiers: [{ count: null, lop_days_each: 0.5 }] },
    },
  }
}

function salaryModuleLop(c: Case): number {
  const byDay = new Map(c.marks.map(m => [m.day, m]))
  // Every day marked, so no unmarked day reads as an absence.
  const records = Array.from({ length: DAYS }, (_, i) => {
    const m = byDay.get(i + 1)
    return { id: `r${i}`, staff_id: STAFF, date: date(i + 1), status: m?.status ?? 'present' } as StaffAttendanceRecord
  })
  const stats = computeStaffAttendanceStats(STAFF, records, [], [], 2026, 6, '2026-06-30')
  const row = computePayrollRow({
    baseAmount: 30000, pfBasic: null, pfApplicable: false, esiOverride: false,
    workingDaysInMonth: DAYS, ...stats, calibration: calibrationFor(c),
  })
  return row.lopTotal
}

function engineLop(c: Case) {
  const policy: PayrollPolicy = {
    ...BUILTIN_POLICY,
    lop: {
      leave: { freeCount: c.leaveFree, tiers: [{ count: null, lopDaysEach: 1 }] },
      late: { freeCount: c.lateFree ?? 3, tiers: [{ count: null, lopDaysEach: 0.5 }] },
    },
  }
  const byDay = new Map(c.marks.map(m => [m.day, m]))
  const records: EngineAttendanceDay[] = Array.from({ length: DAYS }, (_, i) => {
    const m = byDay.get(i + 1)
    return {
      date: date(i + 1), status: (m?.status ?? 'present') as EngineAttendanceDay['status'],
      leaveType: null, leaveApplicationId: null, lateByMinutes: m?.lateBy ?? null, correctionId: null,
    }
  })
  const src = { groupId: null, groupName: 'Everyone', why: 'test' } as never
  return calcAttendance({
    from: date(1), to: date(DAYS), employee: employee(), calendar: calendar(), holidays: [],
    records, policy, policySource: src, calendarSource: src, today: '2026-06-30',
  })
}

describe('salary rules: the same cases through both calculators', () => {
  for (const c of CASES) {
    it(c.name, () => {
      expect(salaryModuleLop(c)).toBeCloseTo(c.lop, 5)
      expect(engineLop(c).lopDays).toBeCloseTo(c.lop, 5)
    })
  }

  it('the engine says which rule charged each day', () => {
    const r = engineLop(CASES[1])
    const half = r.days.find(d => d.date === date(wd(1)))!
    expect(half.lopFraction).toBe(0.5)
    expect(half.reason).toMatch(/Leave rule: 0.5 of a leave/)
    const leave = r.days.find(d => d.date === date(wd(0)))!
    expect(leave.lopFraction).toBe(0)
    expect(leave.reason).toMatch(/free leave/)
  })

  it('a late and early day is not also a late occurrence in either calculator', () => {
    const c = CASES[2]
    expect(engineLop(c).lateOccurrences).toBe(0)
    const records = [{ id: 'x', staff_id: STAFF, date: date(wd(0)), status: 'half_day' } as StaffAttendanceRecord]
    const stats = computeStaffAttendanceStats(STAFF, records, [], [], 2026, 6, date(wd(0)))
    expect(stats.lateCount).toBe(0)
    expect(stats.halfDayCount).toBe(1)
  })
})

describe('grace minutes on both cutoffs: a day is charged once', () => {
  const grace = { lateGraceMinutes: 10, halfDayGraceMinutes: 15 }
  it('an excused half day with a late morning is charged as a late', () => {
    expect(chargeForDay('half_day', { lateByMinutes: 30, earlyByMinutes: 5 }, grace)).toBe('late')
  })
  it('an excused half day with an on-time or graced morning is not charged', () => {
    expect(chargeForDay('half_day', { lateByMinutes: 0, earlyByMinutes: 5 }, grace)).toBeNull()
    expect(chargeForDay('half_day', { lateByMinutes: 8, earlyByMinutes: 5 }, grace)).toBeNull()
  })
  it('a half day past its grace is a half day only, however late the morning', () => {
    expect(chargeForDay('half_day', { lateByMinutes: 30, earlyByMinutes: 60 }, grace)).toBe('half_day')
  })
  it('without grace, statuses are charged as marked', () => {
    expect(chargeForDay('late', undefined)).toBe('late')
    expect(chargeForDay('half_day', undefined)).toBe('half_day')
    expect(chargeForDay('present', undefined)).toBeNull()
  })
})

describe('the old half-day rule is retired', () => {
  it('a stored calibration that still has lop.halfDay is read without it', () => {
    const stored = { lop: { ...DEFAULT_PAYROLL_CALIBRATION.lop, halfDay: { free_count: 0, tiers: [{ count: null, lop_days_each: 0.5 }] } } }
    const merged = mergeCalibration(DEFAULT_PAYROLL_CALIBRATION, stored as never)
    expect('halfDay' in merged.lop).toBe(false)
    expect(merged.lop.leave).toEqual(DEFAULT_PAYROLL_CALIBRATION.lop.leave)
  })
  it('fractional occurrences price exactly across tiers', () => {
    const tiers = [{ count: 1, lop_days_each: 0.5 }, { count: null, lop_days_each: 1 }]
    expect(calcLopDays(1.5, 0, tiers)).toBe(1) // 1 × 0.5 + 0.5 × 1
    expect(calcLopDays(2.5, 1, tiers)).toBe(1) // excess 1.5
    expect(calcLopDays(0.5, 1, tiers)).toBe(0)
  })
})
