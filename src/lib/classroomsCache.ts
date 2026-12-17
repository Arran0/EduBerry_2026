import type { ClassroomWithDetails } from '@/lib/classrooms'

// This device's copy of the account's classroom list, so the classroom
// buttons on Home and Academics paint at once from the last visit and are
// replaced when the fresh list arrives (written back only when it changed).
// Per account, so several accounts on one browser don't see each other's.
const STORAGE_PREFIX = 'classrooms_list_v1_'

export function readCachedClassrooms(userId: string): ClassroomWithDetails[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + userId)
    if (!raw) return null
    const list = JSON.parse(raw)
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

export function writeCachedClassrooms(userId: string, list: ClassroomWithDetails[]): void {
  if (typeof window === 'undefined') return
  try {
    const raw = JSON.stringify(list)
    if (localStorage.getItem(STORAGE_PREFIX + userId) !== raw) localStorage.setItem(STORAGE_PREFIX + userId, raw)
  } catch {
    // ignore — storage full or blocked; the list just loads fresh next time
  }
}
