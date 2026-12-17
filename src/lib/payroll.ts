import { supabase } from './supabase'
import {
  StaffAttendanceRecord, Holiday, AttendanceTimingDelta, deriveDayStatus, computeMonthlyStats,
} from './attendance'

// Shared PF/ESI/LOP/bonus calibration engine — used by both the staff Salary
// Manager and the driver Payroll pay-cycle pages so the math lives in exactly
// one place. Mirrors the calculations in the school's existing payroll Excel
// sheet (per-day rate, ESI wage-ceiling rule, PF on a separate "PF Basic"
// wage) plus a configurable tiered LOP model and a bonus-point-to-rupee engine.

// ============================================
// Types
// ============================================

/** A run of consecutive "excess" occurrences (beyond the free quota), each charged this many LOP days. */
export interface LopTier {
  /** How many occurrences this tier covers. null = absorbs everything remaining (must be the last tier). */
  count: number | null
  lop_days_each: number
}

export interface LopRule {
  /** Occurrences allowed per month before any LOP applies. */
  free_count: number
  tiers: LopTier[]
}

export interface PayrollCalibration {
  pf: { rate: number }                                   // e.g. 0.12 = 12% of PF Basic
  esi: { rate: number; wage_ceiling: number }             // e.g. 0.0075 = 0.75%, ceiling ₹21,000
  lop: {
    late: LopRule
    /**
     * The one leave pool. A full-day absence is one occurrence and a half day is
     * half of one, so a half day uses up half a free leave and the leave tiers
     * price the combined total (P5, 9 Dec 2026). There is no separate half-day
     * rule any more: the old `lop.halfDay` charged a half day a second time,
     * outside the free leave. A stored calibration that still carries it is
     * read without it (`mergeCalibration`).
     */
    leave: LopRule
    /** A late arrival within this many minutes of the effective late cutoff isn't counted as a Late occurrence. */
    lateGraceMinutes: number
    /** A checkout within this many minutes of the effective checkout cutoff is excused — treated as a normal (full) day, not a Half Day. */
    halfDayGraceMinutes: number
  }
  bonus: { mode: 'per_point' | 'pool'; per_point_value: number; pool_amount: number }
}

export const DEFAULT_PAYROLL_CALIBRATION: PayrollCalibration = {
  pf: { rate: 0.12 },
  esi: { rate: 0.0075, wage_ceiling: 21000 },
  lop: {
    late: { free_count: 3, tiers: [{ count: null, lop_days_each: 0.5 }] },
    leave: { free_count: 1, tiers: [{ count: null, lop_days_each: 1 }] },
    // 0 minutes = today's exact behavior (no excuses), so existing cycles are
    // unaffected until an admin opts in.
    lateGraceMinutes: 0,
    halfDayGraceMinutes: 0,
  },
  bonus: { mode: 'per_point', per_point_value: 50, pool_amount: 5000 },
}

/** Stable labels for the items auto-inserted when a cycle is closed, so a reopen can find & remove exactly these. */
export const PAYROLL_ITEM_LABELS = {
  pf: 'PF',
  esi: 'ESI',
  lopLate: 'LOP — Late',
  lopLeave: 'LOP — Leave',
  lopHalfDay: 'LOP — Half Day',
  bonus: 'Task Bonus',
} as const

/**
 * Prefixes written by the previous "apply this recommendation" flow, which
 * stored labels like `Task bonus (June 2026) · 4 pts`. Those rows are the same
 * money as today's automatic Task Bonus / LOP items, so they have to be
 * recognised as machine-generated too — otherwise they'd be mistaken for a
 * manual adjustment and counted a second time on top of the current figures.
 */
const LEGACY_AUTO_PREFIXES = ['Task bonus', 'Absence penalty']

/** True for any item this app generated itself (current scheme or the older recommendation one). */
export function isAutoPayrollLabel(label: string): boolean {
  const values: string[] = Object.values(PAYROLL_ITEM_LABELS)
  if (values.includes(label)) return true
  return LEGACY_AUTO_PREFIXES.some(p => label.startsWith(p))
}

// ============================================
// Calibration storage — global default (site_settings) + per-cycle override
// ============================================

export async function fetchPayrollCalibration(): Promise<PayrollCalibration> {
  const { data, error } = await supabase
    .from('site_settings')
    .select('value')
    .eq('key', 'payroll_calibration')
    .maybeSingle()
  if (error) { console.error('fetchPayrollCalibration failed:', error); return DEFAULT_PAYROLL_CALIBRATION }
  return mergeCalibration(DEFAULT_PAYROLL_CALIBRATION, (data?.value ?? null) as Partial<PayrollCalibration> | null)
}

export async function savePayrollCalibration(cfg: PayrollCalibration): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('site_settings')
    .upsert({ key: 'payroll_calibration', value: cfg as unknown as Record<string, unknown> }, { onConflict: 'key' })
  if (error) { console.error('savePayrollCalibration failed:', error); return { success: false, error: error.message } }
  return { success: true }
}

/**
 * A cycle-level override replaces whole sections (pf / esi / lop / bonus) of
 * the base calibration, not individual fields — except `lop`, which merges
 * per-field. That's what lets an *older* stored calibration (from before
 * halfDay/lateGraceMinutes/halfDayGraceMinutes existed) fall back to the
 * default for just those new keys instead of leaving them `undefined`.
 */
export function mergeCalibration(
  base: PayrollCalibration,
  override: Partial<PayrollCalibration> | null | undefined,
): PayrollCalibration {
  if (!override) return base
  return {
    pf: override.pf ?? base.pf,
    esi: override.esi ?? base.esi,
    lop: {
      late: override.lop?.late ?? base.lop.late,
      leave: override.lop?.leave ?? base.lop.leave,
      lateGraceMinutes: override.lop?.lateGraceMinutes ?? base.lop.lateGraceMinutes,
      halfDayGraceMinutes: override.lop?.halfDayGraceMinutes ?? base.lop.halfDayGraceMinutes,
    },
    bonus: override.bonus ?? base.bonus,
  }
}

// ============================================
// LOP tiers
// ============================================

/**
 * Loss-of-pay days earned by `occurrences` lates/leaves in a month.
 *
 *   excess = max(0, occurrences − free quota)
 *
 * Every excess occurrence is then charged against the tiers in order. A tier
 * with `count: n` covers the next n occurrences at `lop_days_each` days each;
 * a tier with `count: null` covers everything remaining. For the flat policy
 * most schools use ("each excess leave costs one day's pay") that is a single
 * open-ended tier, and the whole thing reduces to
 * `(occurrences − allowed) × lop_days_each`. For an escalating policy the
 * tiers make each successive occurrence dearer than the last.
 *
 * Once the configured tiers are exhausted the **last tier's rate carries on**
 * for any remaining occurrences. Without that, a policy built only from finite
 * tiers would stop charging entirely past the final tier, so someone with ten
 * unauthorised leaves would lose exactly as much pay as someone with five —
 * escalating schedules are meant to get harsher, never to cap out.
 */
export function calcLopDays(occurrences: number, freeCount: number, tiers: LopTier[]): number {
  return excessCost(0, occurrences - Math.max(0, freeCount), tiers)
}

/**
 * LOP days for the stretch of excess occurrences from `from` to `to` (both
 * counted past the free quota, and either may be fractional: a half day is
 * half an occurrence). Tier n covers the excess between the end of tier n−1
 * and `count` more; the last tier's rate carries on for ever. Charging a
 * stretch rather than whole occurrences is what lets a half day sit across a
 * tier boundary, or half inside the free leave, and still be priced exactly.
 */
export function excessCost(from: number, to: number, tiers: LopTier[]): number {
  const a = Math.max(0, from)
  const b = Math.max(0, to)
  if (b <= a || tiers.length === 0) return 0
  let days = 0
  let start = 0
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]
    const last = i === tiers.length - 1
    const end = t.count == null || last ? Infinity : start + t.count
    const lo = Math.max(a, start)
    const hi = Math.min(b, end)
    if (hi > lo) days += (hi - lo) * t.lop_days_each
    if (end >= b) break
    start = end
  }
  return days
}

/** What a half day weighs in the leave pool. */
export const HALF_DAY_LEAVE_WEIGHT = 0.5

// ============================================
// Bonus points → rupees
// ============================================

/** Per-point: rate × points each. Pool: a fixed amount split proportionally among everyone with points > 0. */
export function computeBonusAmounts(
  pointsMap: Record<string, number>,
  bonus: PayrollCalibration['bonus'],
): Record<string, number> {
  const out: Record<string, number> = {}
  if (bonus.mode === 'per_point') {
    for (const [id, pts] of Object.entries(pointsMap)) {
      if (pts > 0) out[id] = Math.round(pts * bonus.per_point_value)
    }
    return out
  }
  const totalPoints = Object.values(pointsMap).reduce((s, p) => s + (p > 0 ? p : 0), 0)
  if (totalPoints <= 0) return out
  for (const [id, pts] of Object.entries(pointsMap)) {
    if (pts > 0) out[id] = Math.round((bonus.pool_amount * pts) / totalPoints)
  }
  return out
}

// ============================================
// Attendance → late/leave counts
// ============================================

export interface StaffPayrollAttendance {
  lateCount: number
  leaveCount: number
  halfDayCount: number
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** Grace periods, applied against each day's actual lateness/earliness in minutes. */
export interface AttendanceGrace {
  lateGraceMinutes: number
  halfDayGraceMinutes: number
  /** From `fetchAttendanceTimingDeltas`, keyed `${staff_id}|${date}`. */
  timingDeltas: Map<string, AttendanceTimingDelta>
}

/**
 * Late/leave/half-day occurrence counts for one staff member across a
 * calendar month, derived day-by-day (holiday/non-working-day-aware, via the
 * same `deriveDayStatus` the attendance module itself uses).
 *
 * `leaveCount` is not counted here at all — it is read straight off
 * `computeMonthlyStats(...).absent`, the very number the staff member's
 * attendance calendar prints on its "Absent" chip. Sharing the function
 * rather than mirroring its rules is the point: the payroll Leave column and
 * the calendar popup opened from the same row can then never drift apart,
 * whatever changes to holiday, non-working-day or absence handling land in
 * the attendance module later. Every downstream figure — LOP days, LOP rupees,
 * earned wage, ESI, the items snapshotted when the cycle is locked, and the
 * NCP days on the statutory returns — is derived from this one count.
 *
 * `on_leave` is tracked as its own chip on the calendar and, same as here, is
 * not folded into Absent — approved Casual/Medical leave is written by the
 * attendance sync as `absent` with a `leave_application_id`, not `on_leave`,
 * so this does not exempt approved leave from LOP.
 *
 * `today` decides where the month stops being adjudicated: days after it are
 * still ahead and are never absences. Pass the school's own date (the server
 * clock in the school timezone, as the calendar uses) — the default reads the
 * device's UTC date, which sits a day behind for part of every day in India.
 *
 * With `grace` supplied, a Late day within `lateGraceMinutes` of the cutoff —
 * or a Half Day checkout within `halfDayGraceMinutes` of the checkout cutoff —
 * is excused: treated as a normal day and left out of both counts entirely.
 * Without it (the default), behavior is unchanged from before grace existed.
 */
export function computeStaffAttendanceStats(
  staffId: string,
  records: StaffAttendanceRecord[],
  holidays: Holiday[],
  nonWorkingDays: Holiday[],
  year: number,
  month: number,
  today: string = new Date().toISOString().split('T')[0],
  grace?: AttendanceGrace,
): StaffPayrollAttendance {
  const holidaySet = new Set(holidays.map(h => h.date))
  const nonWorkingSet = new Set(nonWorkingDays.map(h => h.date))
  const myRecords = records.filter(r => r.staff_id === staffId)
  const recordByDate = new Map(myRecords.map(r => [r.date, r]))
  const lastDay = daysInMonth(year, month)
  let lateCount = 0
  let halfDayCount = 0
  for (let d = 1; d <= lastDay; d++) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const status = deriveDayStatus(dateStr, recordByDate.get(dateStr), holidaySet, nonWorkingSet, today)
    const charge = chargeForDay(status, grace?.timingDeltas.get(`${staffId}|${dateStr}`), grace)
    if (charge === 'late') lateCount++
    else if (charge === 'half_day') halfDayCount++
  }
  // The one number the Leave column shows and every calculation below it uses:
  // the calendar's own Absent count for this staff member and month.
  const { absent: leaveCount } = computeMonthlyStats(
    year, month, myRecords, holidays, today, nonWorkingDays,
  )
  return { lateCount, leaveCount, halfDayCount }
}

/**
 * What one day is charged as: one thing at most. A day holds a single status,
 * and the punch (staff_attendance_punch_at, school migration 0016) turns a late
 * arrival into a half day when the person also leaves before the checkout
 * cutoff, so a half day is never also a late. The grace minutes are where the
 * two could part: a half day excused by its grace falls back to what the
 * morning was, a late (charged only if outside the late grace), rather than
 * vanishing or being charged as both.
 */
export function chargeForDay(
  status: string | null,
  delta: AttendanceTimingDelta | undefined,
  grace?: Pick<AttendanceGrace, 'lateGraceMinutes' | 'halfDayGraceMinutes'>,
): 'late' | 'half_day' | null {
  const lateCounts = () => !grace || (delta?.lateByMinutes ?? Infinity) > grace.lateGraceMinutes
  if (status === 'late') return lateCounts() ? 'late' : null
  if (status !== 'half_day') return null
  const halfExcused = !!grace && (delta?.earlyByMinutes ?? Infinity) <= grace.halfDayGraceMinutes
  if (!halfExcused) return 'half_day'
  // Excused half day: charge the morning only if it was late past its grace.
  return (delta?.lateByMinutes ?? 0) > 0 && lateCounts() ? 'late' : null
}

// ============================================
// Per-record payroll math
// ============================================

export interface PayrollRowInputs {
  baseAmount: number
  pfBasic: number | null
  pfApplicable: boolean
  esiOverride: boolean | null
  workingDaysInMonth: number
  lateCount: number
  leaveCount: number
  halfDayCount: number
  calibration: PayrollCalibration
}

export interface PayrollRowResult {
  salaryPerDay: number
  lopFromLate: number
  lopFromLeave: number
  lopFromHalfDay: number
  lopTotal: number
  daysWorked: number
  earnedWage: number
  pf: number
  esi: number
}

/** Mirrors the sheet's `(daysWorked)*(salary/day)` earned-wage formula, then PF (fixed) and ESI (ROUNDUP 0.75%). */
export function computePayrollRow(inputs: PayrollRowInputs): PayrollRowResult {
  const { baseAmount, pfBasic, pfApplicable, esiOverride, workingDaysInMonth, lateCount, leaveCount, halfDayCount, calibration } = inputs

  const salaryPerDay = workingDaysInMonth > 0 ? baseAmount / workingDaysInMonth : 0
  const lopFromLate = calcLopDays(lateCount, calibration.lop.late.free_count, calibration.lop.late.tiers)
  // One leave pool: full days first, then each half day as half a leave. The
  // half days' share is what they add on top of the full days, so a month of
  // leave only is priced exactly as before and the free leave is never spent
  // twice. With escalating tiers the total is the same in any order; only the
  // split between the two lines depends on it.
  const leave = calibration.lop.leave
  const free = Math.max(0, leave.free_count)
  const leaveUnits = leaveCount + halfDayCount * HALF_DAY_LEAVE_WEIGHT
  const lopFromLeave = calcLopDays(leaveCount, leave.free_count, leave.tiers)
  const lopFromHalfDay = excessCost(leaveCount - free, leaveUnits - free, leave.tiers)
  const lopTotal = lopFromLate + lopFromLeave + lopFromHalfDay
  const daysWorked = Math.max(0, workingDaysInMonth - lopTotal)
  const earnedWage = Math.round(daysWorked * salaryPerDay)

  const esiApplicable = esiOverride ?? (baseAmount > 0 && baseAmount <= calibration.esi.wage_ceiling)
  const esi = esiApplicable ? Math.ceil(earnedWage * calibration.esi.rate) : 0
  const pf = pfApplicable ? Math.round((pfBasic ?? 0) * calibration.pf.rate) : 0

  return { salaryPerDay, lopFromLate, lopFromLeave, lopFromHalfDay, lopTotal, daysWorked, earnedWage, pf, esi }
}
