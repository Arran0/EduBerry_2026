import { describe, expect, it } from 'vitest'
import { describeNotice, isLateApplication, leaveStartsAt, noticeHours } from './leave'

// 10:00 IST on 15 Dec 2026 is 04:30 UTC.
const MORNING = Date.parse('2026-12-15T04:30:00Z')

describe('late applications (less than 24 hours before the leave starts)', () => {
  it('starts a leave at midnight IST on its first day', () => {
    expect(new Date(leaveStartsAt('2026-12-16')).toISOString()).toBe('2026-12-15T18:30:00.000Z')
  })

  it('counts the hours of notice from when it was sent', () => {
    expect(noticeHours('2026-12-16', MORNING)).toBe(14)
    expect(noticeHours('2026-12-17', MORNING)).toBe(38)
  })

  it('flags today and tomorrow from a 10 AM application, not the day after', () => {
    expect(isLateApplication('2026-12-15', MORNING)).toBe(true)
    expect(isLateApplication('2026-12-16', MORNING)).toBe(true)
    expect(isLateApplication('2026-12-17', MORNING)).toBe(false)
  })

  it('reads the sent time as stored (an ISO timestamp)', () => {
    expect(isLateApplication('2026-12-16', '2026-12-14T18:29:00Z')).toBe(false) // 24h 1m ahead
    expect(isLateApplication('2026-12-16', '2026-12-14T18:31:00Z')).toBe(true) // 23h 59m ahead
  })

  it('never flags a missing date', () => {
    expect(isLateApplication('', MORNING)).toBe(false)
  })

  it('says how much notice it gave', () => {
    expect(describeNotice('2026-12-16', MORNING)).toBe('14 hours before it started')
    expect(describeNotice('2026-12-15', MORNING)).toBe('after it had started')
    expect(describeNotice('2026-12-16', Date.parse('2026-12-15T18:00:00Z'))).toBe('less than an hour before it started')
  })
})
