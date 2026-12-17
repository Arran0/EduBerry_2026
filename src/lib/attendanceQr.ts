// QR attendance, the app's side (supabase-migrations/attendance_qr_cards.sql,
// ported from EdZee's 0031, 0088 and 0093).
//
// A QR card is `EZ1.<card id>.<signature>`, made by the school's database; the
// card id is not the person's id and the signing key never leaves the
// database. A small camera button on the class register and on the staff
// attendance report looks a card up first (attendance_qr_identify), shows who
// it is, then records the scan: a row inserted into attendance_scans, which
// the database checks and marks the usual way. Scans are online only.

import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export type PersonKind = 'student' | 'staff' | 'support'

/** The person's QR token (their own, or someone else's for staff who may print it). Null if refused. */
export async function fetchQrToken(kind: PersonKind, personId: string): Promise<{ token: string | null; error?: string }> {
  const { data, error } = await supabase.rpc('attendance_qr_token', { p_kind: kind, p_person: personId })
  if (error) return { token: null, error: error.message }
  return { token: data as string }
}

/** A new card for a lost one; the old QR is refused from now on. */
export async function reissueQr(kind: PersonKind, personId: string): Promise<{ token: string | null; error?: string }> {
  const { data, error } = await supabase.rpc('attendance_qr_reissue', { p_kind: kind, p_person: personId })
  if (error) return { token: null, error: error.message }
  return { token: data as string }
}

/** Only an attendance QR is sent to the school; anything else is refused on the spot. */
export function looksLikeAttendanceQr(text: string): boolean {
  return /^EZ1\.[A-Za-z0-9_-]{8,40}\.[A-Za-z0-9_-]{8,40}$/.test(text.trim())
}

export type ScanOutcome =
  | { kind: 'marked' | 'duplicate'; name: string; personKind: PersonKind; action: string | null; status: string | null; message: string | null }
  | { kind: 'refused'; message: string }

/**
 * What the scanner picked after seeing who it was: a student's mark, or a
 * staff member's check-in, check-out or (an admin or the principal) their
 * day. Without one, a scan does the usual thing.
 */
export type ScanRequest = 'present' | 'absent' | 'late' | 'half_day' | 'check_in' | 'check_out'

/** One scan, now. The database checks the card and marks; a refusal comes back in its words. */
export async function recordScan(
  token: string,
  place: string | null,
  opts: { requested?: ScanRequest | null; homeroomId?: string | null } = {},
): Promise<ScanOutcome> {
  const { data, error } = await supabase
    .from('attendance_scans')
    .insert({
      token: token.trim(),
      place,
      ...(opts.requested ? { requested: opts.requested } : {}),
      ...(opts.homeroomId ? { homeroom_id: opts.homeroomId } : {}),
    })
    .select('result, person_name, person_kind, action, status, message')
    .single()
  if (error) {
    console.error('recordScan error:', error)
    return { kind: 'refused', message: error.message || 'This QR could not be recorded.' }
  }
  const r = data as { result: 'marked' | 'duplicate'; person_name: string; person_kind: PersonKind; action: string | null; status: string | null; message: string | null }
  return { kind: r.result, name: r.person_name, personKind: r.person_kind, action: r.action, status: r.status, message: r.message }
}

/** A card's owner and how their day stands, from attendance_qr_identify. */
export interface QrPerson {
  kind: PersonKind
  id: string
  name: string
  avatar_url: string | null
  /** Staff: their role; support staff: their designation. */
  detail?: string | null
  /** The school's date. */
  date: string
  /** An admin or the principal may set a staff member's day by hand. */
  can_mark_staff: boolean
  /** Students: this year's classes and today's mark in each. */
  homerooms?: { id: string; name: string; status: string | null; on_leave: boolean }[]
  /** Staff and support staff: today's record, if any. */
  today?: { status: string | null; check_in: string | null; check_out: string | null; check_in_2?: string | null; check_out_2?: string | null } | null
}

export type IdentifyResult =
  | { ok: true; person: QrPerson }
  | { ok: false; message: string }

/** Who a scanned card belongs to. Nothing is marked. */
export async function identifyQr(token: string): Promise<IdentifyResult> {
  if (!looksLikeAttendanceQr(token)) return { ok: false, message: 'Not an attendance QR from this school' }
  const { data, error } = await supabase.rpc('attendance_qr_identify', { p_token: token.trim() })
  if (error) return { ok: false, message: error.message || 'This card could not be read' }
  return { ok: true, person: data as QrPerson }
}

/** The school's QR switch (site_settings 'attendance_qr'); on unless an admin turned it off. */
export async function fetchQrEnabled(): Promise<boolean> {
  const { data, error } = await supabase.from('site_settings').select('value').eq('key', 'attendance_qr').maybeSingle()
  if (error) { console.error('fetchQrEnabled error:', error); return true }
  const v = (data?.value ?? null) as { enabled?: boolean } | null
  return v?.enabled !== false
}

export async function saveQrEnabled(enabled: boolean): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from('site_settings').upsert({ key: 'attendance_qr', value: { enabled } }, { onConflict: 'key' })
  if (error) { console.error('saveQrEnabled error:', error); return { success: false, error: error.message } }
  canScanAsked = null
  canScanListeners.forEach(f => f())
  return { success: true }
}

// One question per page load: whether the camera buttons show. The database
// answers (the role and the school's switch together).
let canScanAsked: Promise<boolean> | null = null
const canScanListeners = new Set<() => void>()

export function askCanScan(): Promise<boolean> {
  canScanAsked ??= Promise.resolve(supabase.rpc('can_scan_attendance')).then(
    ({ data, error }) => { if (error) { canScanAsked = null; return false } return data === true },
    () => { canScanAsked = null; return false },
  )
  return canScanAsked
}

/** Whether to show the camera buttons; false until the database has said yes. */
export function useCanScan(enabled = true): boolean {
  const [can, setCan] = useState(false)
  useEffect(() => {
    if (!enabled) { setCan(false); return }
    let live = true
    const ask = () => { askCanScan().then(v => { if (live) setCan(v) }) }
    ask()
    canScanListeners.add(ask)
    return () => { live = false; canScanListeners.delete(ask) }
  }, [enabled])
  return can
}

/** The roles that may scan QR cards; smart boards, students and parents never. */
export const SCANNER_ROLES = ['admin', 'principal', 'coordinator', 'teacher'] as const

/**
 * Whether a role is one the database lets scan (public.can_scan_attendance,
 * which also follows the school's switch); this only hides what it would refuse.
 */
export function canOpenScanner(role: string | null | undefined, qrEnabled: boolean): boolean {
  if (!role || !qrEnabled) return false
  return (SCANNER_ROLES as readonly string[]).includes(role)
}

/** Whether the signed-in person may print other staff's and support staff's QR cards (admins and principals). */
export async function canPrintStaffCards(): Promise<boolean> {
  const { data, error } = await supabase.rpc('can_print_staff_cards')
  if (error) { console.error('canPrintStaffCards error:', error); return false }
  return data === true
}
