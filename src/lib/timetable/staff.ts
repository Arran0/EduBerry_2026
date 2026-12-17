// Everyone the timetable can give periods to: staff with a login (profiles)
// and support staff (no login, their own table, src/lib/supportStaff.ts), for
// example a PT coach or a lab assistant kept as support staff.
//
// Both share one id space. A support staff member's id goes into teacher_ids
// exactly as a teacher's does, and ids never collide, so every clash check
// (generator, health, solver) works across both without knowing the kind. The
// database accepts either kind of id in the timetable's teacher columns
// (supabase-migrations/timetable_support_staff.sql). Converting a staff
// account to support staff (/api/admin/convert-to-support) makes a new support
// staff row under a new id, so their periods do not follow them.

import { fetchStaffProfiles } from '../admin'
import { fetchSupportStaff } from '../supportStaff'
import type { SupportStaff } from '../supportStaff'
import type { UserProfile } from '../supabase'

export const SUPPORT_STAFF_LABEL = 'Support staff'

/** A profile, or a support staff member in a profile's shape. */
export type TimetableStaff = UserProfile & { is_support_staff?: boolean }

/** A support staff member as the timetable lists them: labelled, with no email. */
export function supportStaffAsTimetableStaff(s: Pick<SupportStaff, 'id' | 'full_name' | 'created_at' | 'updated_at'>): TimetableStaff {
  return {
    id: s.id,
    full_name: s.full_name,
    email: '',
    role: 'teacher',
    display_role: SUPPORT_STAFF_LABEL,
    is_support_staff: true,
    created_at: s.created_at ?? '',
    updated_at: s.updated_at ?? '',
  }
}

/**
 * Staff profiles and active support staff, by name. Should a profile and an
 * active support staff row ever share an id, the support staff row wins;
 * inactive support staff are left out.
 */
export function mergeTimetableStaff(profiles: UserProfile[], support: SupportStaff[]): TimetableStaff[] {
  const active = support.filter((s) => s.is_active)
  const supportIds = new Set(active.map((s) => s.id))
  return [
    ...profiles.filter((p) => !supportIds.has(p.id)),
    ...active.map(supportStaffAsTimetableStaff),
  ].sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? ''))
}

export async function fetchTimetableStaff(): Promise<TimetableStaff[]> {
  const [profiles, support] = await Promise.all([fetchStaffProfiles(), fetchSupportStaff({ activeOnly: true })])
  return mergeTimetableStaff(profiles, support)
}

/** The line under a name in a staff picker: the email, or "Support staff". */
export function staffMeta(t: TimetableStaff | undefined | null): string | undefined {
  if (!t) return undefined
  return t.is_support_staff ? SUPPORT_STAFF_LABEL : t.email || undefined
}
