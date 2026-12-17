import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {}, isMissingRelation: () => false }))
vi.mock('./supabase', () => ({ supabase: {}, isMissingRelation: () => false }))

const { classroomYearCode, homeroomYearCode, homeroomsOfYearFilter, currentYearCode } = await import('./classroomHomerooms')

const year = (code: string, id: string, is_active = false) => ({
  id, code, starts_on: `${code.slice(0, 4)}-04-01`, ends_on: `${Number(code.slice(0, 4)) + 1}-03-31`,
  is_active, status: 'active' as const, promoted_at: null, notes: null,
})
const YEARS = [year('2026-27', 'y26', true), year('2027-28', 'y27')]

describe('classroomYearCode', () => {
  it('is the stored session holding the start date', () => {
    expect(classroomYearCode('2027-04-01', YEARS)).toBe('2027-28')
  })
  it('falls back to April to March without a stored session', () => {
    expect(classroomYearCode('2025-06-10', YEARS)).toBe('2025-26')
    expect(classroomYearCode('2026-02-01', [])).toBe('2025-26')
  })
  it('has none without a start date', () => {
    expect(classroomYearCode(null, YEARS)).toBeNull()
  })
})

describe('homeroomYearCode', () => {
  it('takes the stored session over the year text', () => {
    expect(homeroomYearCode({ academic_year: '2026-27', academic_year_id: 'y27' }, YEARS)).toBe('2027-28')
  })
  it('reads the year text when no session is stored', () => {
    expect(homeroomYearCode({ academic_year: '2026-2027', academic_year_id: null }, YEARS)).toBe('2026-27')
    expect(homeroomYearCode({ academic_year: null }, YEARS)).toBeNull()
  })
})

describe('homeroomsOfYearFilter', () => {
  it('matches the stored session, or the year text where none is stored', () => {
    expect(homeroomsOfYearFilter('2026-27', YEARS))
      .toBe('academic_year_id.eq.y26,and(academic_year_id.is.null,academic_year.eq.2026-27)')
    expect(homeroomsOfYearFilter('2030-31', YEARS)).toBe('and(academic_year_id.is.null,academic_year.eq.2030-31)')
  })
})

describe('currentYearCode', () => {
  it('is the active session', () => {
    expect(currentYearCode(YEARS, '2027-06-01')).toBe('2026-27')
  })
  it('else the session holding today, else April to March', () => {
    expect(currentYearCode([year('2027-28', 'y27')], '2027-06-01')).toBe('2027-28')
    expect(currentYearCode([], '2027-01-15')).toBe('2026-27')
  })
})
