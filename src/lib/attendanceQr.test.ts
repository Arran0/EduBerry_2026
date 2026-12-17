// ============================================================================
// QR attendance, the app's side (supabase-migrations/attendance_qr_cards.sql,
// ported from EdZee's attendanceScanner tests). The database decides who may
// scan and what a card marks; these check what the app sends it, what it
// refuses before asking, and the roles it offers the camera buttons to.
// ============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest'

let rpcCalls: { name: string; args: unknown }[] = []
let rpcResult: { data: unknown; error: unknown } = { data: null, error: null }
let inserted: Record<string, unknown>[] = []
let insertResult: { data: unknown; error: unknown } = { data: null, error: null }

vi.mock('./supabase', () => ({
  supabase: {
    rpc: async (name: string, args?: unknown) => {
      rpcCalls.push({ name, args })
      return rpcResult
    },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        inserted.push({ table, ...row })
        const chain = { select: () => chain, single: async () => insertResult }
        return chain
      },
    }),
  },
}))

const { canOpenScanner, looksLikeAttendanceQr, identifyQr, recordScan } = await import('./attendanceQr')

const CARD = 'EZ1.Ab3dE5gH9jKl.mN0pQr_sT-uVwXyz'

beforeEach(() => {
  rpcCalls = []
  rpcResult = { data: null, error: null }
  inserted = []
  insertResult = { data: null, error: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the scanner, by role', () => {
  it('is offered to admins, principals, coordinators and teachers while the school has QR on', () => {
    for (const role of ['admin', 'principal', 'coordinator', 'teacher']) {
      expect(canOpenScanner(role, true), role).toBe(true)
      expect(canOpenScanner(role, false), role).toBe(false)
    }
  })

  it('is never offered to a student, a parent, a driver or a smart board, nor before the profile has loaded', () => {
    for (const role of ['student', 'parent', 'driver', 'smartboard', '', null, undefined]) expect(canOpenScanner(role, true)).toBe(false)
  })
})

describe('what counts as an attendance card', () => {
  it('is EZ1, a card id and a signature', () => {
    expect(looksLikeAttendanceQr(CARD)).toBe(true)
    expect(looksLikeAttendanceQr(`  ${CARD}\n`)).toBe(true)
  })

  it('refuses anything else before asking the school', async () => {
    for (const text of ['https://example.com', 'EZ1.short.sig', 'EZ2.Ab3dE5gH9jKl.mN0pQr_sT-uVwXyz', 'EZ1.Ab3dE5gH9jKl.mN0pQr sT', '']) {
      expect(looksLikeAttendanceQr(text), text).toBe(false)
    }
    const r = await identifyQr('https://example.com')
    expect(r.ok).toBe(false)
    expect(rpcCalls).toHaveLength(0)
  })
})

describe('a scan', () => {
  it('looks the card up before marking anything', async () => {
    rpcResult = { data: { kind: 'staff', id: 'b', name: 'Bala', avatar_url: null, date: '2026-12-17', can_mark_staff: true, today: null }, error: null }
    const r = await identifyQr(` ${CARD} `)
    expect(rpcCalls).toEqual([{ name: 'attendance_qr_identify', args: { p_token: CARD } }])
    expect(r).toMatchObject({ ok: true, person: { kind: 'staff', name: 'Bala' } })
  })

  it('a refusal comes back in the database’s words', async () => {
    rpcResult = { data: null, error: { message: 'This card was replaced on 17 Dec 2026. Use the new card.' } }
    expect(await identifyQr(CARD)).toEqual({ ok: false, message: 'This card was replaced on 17 Dec 2026. Use the new card.' })
  })

  it('sends the card, the pick and the class, never a time or a person', async () => {
    insertResult = { data: { result: 'marked', person_name: 'Chitra', person_kind: 'student', action: 'marked', status: 'late', message: null }, error: null }
    const o = await recordScan(CARD, null, { requested: 'late', homeroomId: 'h6a' })
    expect(inserted).toEqual([{ table: 'attendance_scans', token: CARD, place: null, requested: 'late', homeroom_id: 'h6a' }])
    expect(o).toEqual({ kind: 'marked', name: 'Chitra', personKind: 'student', action: 'marked', status: 'late', message: null })
  })

  it('with nothing picked sends only the card', async () => {
    insertResult = { data: { result: 'duplicate', person_name: 'Bala', person_kind: 'staff', action: null, status: null, message: 'Already counted a moment ago' }, error: null }
    const o = await recordScan(CARD, 'Gate')
    expect(inserted).toEqual([{ table: 'attendance_scans', token: CARD, place: 'Gate' }])
    expect(o.kind).toBe('duplicate')
  })

  it('a refused scan says why', async () => {
    insertResult = { data: null, error: { message: 'QR attendance is off for this school.' } }
    expect(await recordScan(CARD, null)).toEqual({ kind: 'refused', message: 'QR attendance is off for this school.' })
  })
})
