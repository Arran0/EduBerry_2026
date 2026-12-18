import { fetchRawSetting, peekAllSettings } from '@/lib/pageConfig'

/* Warms what a page needs before the person opens it: every page banner's
   image (into the browser's cache) and the code of the pages their role uses,
   so opening one paints its banner and skeleton at once instead of filling in.

   Runs once per tab, after the first page has settled, one item at a time in
   idle moments. Skipped on Data Saver and 2G, where the bytes cost more than
   the wait. */

const STAFF_PAGES = ['/tasks', '/academics', '/more/attendance', '/more/staff-attendance', '/more/exam', '/more/timetable', '/more/staff-leave', '/more/leave']
const ADMIN_PAGES = ['/more/fees', '/more/salary', '/more/bus', '/more/admin-space']
const STUDENT_PAGES = ['/academics', '/more/attendance', '/more/exam', '/more/leave', '/more/fees', '/more/bus', '/more/timetable']

export function pagesFor(role: string): string[] {
  const common = ['/home', '/announcements', '/more', '/profile']
  if (role === 'student') return [...common, ...STUDENT_PAGES]
  if (role === 'driver' || role === 'smartboard') return common
  if (role === 'admin' || role === 'principal') return [...common, ...STAFF_PAGES, ...ADMIN_PAGES]
  return [...common, ...STAFF_PAGES]
}

/** Every banner image the school has set, from the settings table. */
function bannerImageUrls(values: Record<string, unknown>): string[] {
  const urls = new Set<string>()
  for (const [key, value] of Object.entries(values)) {
    if (!key.includes('banner')) continue
    if (typeof value === 'string' && /^https?:\/\//.test(value)) urls.add(value)
    const img = value && typeof value === 'object' ? (value as { imageUrl?: unknown }).imageUrl : null
    if (typeof img === 'string' && /^https?:\/\//.test(img)) urls.add(img)
  }
  return [...urls]
}

type Idle = (cb: () => void) => void
const whenIdle: Idle = cb => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 3000 })
  else window.setTimeout(cb, 200)
}

let warmed = false

export function warmApp(role: string, prefetchPage: (href: string) => void): void {
  if (warmed || typeof window === 'undefined') return
  warmed = true
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? '')) return

  const here = window.location.pathname
  const queue: (() => void)[] = []
  fetchRawSetting('branding').then(() => {
    for (const url of bannerImageUrls(peekAllSettings() ?? {})) {
      queue.push(() => { const img = new Image(); img.decoding = 'async'; img.src = url })
    }
    for (const href of pagesFor(role)) {
      if (href !== here) queue.push(() => prefetchPage(href))
    }
    // The OD / Leave popups' code, so they open straight to their skeletons
    // from the attendance pages: students apply in the student one, staff
    // apply in theirs and answer students' in the student one.
    if (role !== 'driver' && role !== 'smartboard') {
      queue.push(() => { void import('@/components/leave/StudentLeaveModal') })
      if (role !== 'student') queue.push(() => { void import('@/components/leave/StaffLeaveModal') })
    }
    const next = () => {
      const job = queue.shift()
      if (!job) return
      try { job() } catch { /* a failed warm-up is only a slower first open */ }
      whenIdle(next)
    }
    // Let the page the person is on finish first.
    window.setTimeout(() => whenIdle(next), 1500)
  }).catch(() => { /* offline: nothing to warm */ })
}
