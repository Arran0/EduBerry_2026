// On desktop the School Overview panel sits under the week calendar and the
// card deck by default. Admins can drag it above them; where they left it is
// stored per-account so multiple accounts on one browser don't clash.
const STORAGE_PREFIX = 'home_overview_first_'

export function getHomeOverviewFirst(userId: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(STORAGE_PREFIX + userId) === '1'
  } catch {
    return false
  }
}

export function setHomeOverviewFirst(userId: string, first: boolean): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STORAGE_PREFIX + userId, first ? '1' : '0')
  } catch {
    // ignore — preference just won't persist
  }
}
