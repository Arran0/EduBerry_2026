'use client'

/* Report cards while they load (design language, "grow from the skeleton").

   Kept out of ReportCardsSection so the Academics page can show it while that
   section's code is still in flight: the real header, and for staff the real
   panel chrome — tabs, search box and as many recently-opened rows as the
   panel will show — so the loaded section grows from this with no jump. */

import React from 'react'
import { Award, ChevronDown, Search, Table2, User as UserIcon } from 'lucide-react'
import { getRecentReportCardStudentIds } from '@/lib/reportCardVisits'

/** Students the staff search lists under "Recently opened". */
export const REPORT_CARD_RECENT_LIMIT = 5

/** How many recently-opened rows the staff search will show for this viewer:
 *  read from the same list it reads, so the skeleton has the real count. */
export function recentReportCardCount(viewerId: string): number {
  return getRecentReportCardStudentIds(viewerId, REPORT_CARD_RECENT_LIMIT).length
}

/** The "Recently opened" list at its real size, while its names load. */
export function RecentReportCardsSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-busy="true">
      <p className="eyebrow text-slate-400 mb-2">Recently opened</p>
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2">
            <div className="skeleton w-7 h-7 rounded-full flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="h-5 flex items-center"><div className="skeleton h-3.5 w-36 max-w-full rounded" /></div>
              <div className="h-4 flex items-center"><div className="skeleton h-2.5 w-20 rounded" /></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** The staff search's empty state, exactly as it renders with no recent list. */
function SearchPrompt({ narrow }: { narrow: boolean }) {
  return (
    <div className="text-center py-10 px-3 sm:px-0">
      <UserIcon size={28} className="text-slate-300 mx-auto mb-2" />
      <p className="text-slate-500 text-sm">Search for a student to view their report cards</p>
      {narrow && (
        <p className="text-xs text-slate-400 mt-1">
          You can only see students from classrooms you&apos;re a member of.
        </p>
      )}
    </div>
  )
}

/** One report card while a student's cards load: the slate header, the
 *  student strip and a handful of subject rows, at the loaded card's sizes. */
export function ReportCardSkeleton() {
  return (
    <div className="rounded-none sm:rounded-2xl border-y sm:border border-slate-200 bg-white overflow-hidden sm:shadow-sm" aria-busy="true">
      <span className="sr-only">Loading report cards…</span>
      <div className="bg-gradient-to-br from-slate-600 to-slate-700 px-3 py-3 sm:px-6 sm:py-5">
        <div className="flex items-start gap-2.5 sm:gap-4">
          <div className="w-[36px] h-[36px] sm:w-[44px] sm:h-[44px] bg-white/10 rounded-xl sm:rounded-2xl border border-white/15 flex-shrink-0" />
          <div className="flex-1 min-w-0 space-y-2 pt-0.5">
            <div className="h-2.5 w-20 rounded bg-white/15" />
            <div className="h-4 sm:h-5 w-44 max-w-full rounded bg-white/20" />
            <div className="h-3 w-28 rounded bg-white/15" />
          </div>
        </div>
      </div>
      <div className="px-3 py-2.5 sm:px-6 sm:py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2 sm:gap-4">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="space-y-1.5">
            <div className="skeleton h-2.5 w-12 rounded" />
            <div className="skeleton h-3.5 w-24 max-w-full rounded" />
          </div>
        ))}
      </div>
      <div className="bg-slate-50 border-b-2 border-slate-200 px-2 py-2 sm:px-4 sm:py-3">
        <div className="skeleton h-2.5 w-1/3 rounded" />
      </div>
      <div className="divide-y divide-slate-100">
        {[0, 1, 2, 3, 4].map(i => (
          <div key={i} className="flex items-center gap-3 px-2 py-2.5 sm:px-4 sm:py-3.5">
            <div className="skeleton h-3.5 w-24 rounded" />
            <div className="skeleton h-3 flex-1 rounded" />
            <div className="skeleton h-3.5 w-10 rounded" />
            <div className="skeleton h-5 w-8 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * The whole section while its code loads. A student's panel opens collapsed,
 * so theirs is the header alone; staff get the always-open panel as it first
 * renders — the Individual tab with its search and recent list.
 */
export default function ReportCardsSectionSkeleton({
  isStudent, viewerId = '', narrowSearch = false,
}: {
  isStudent: boolean
  viewerId?: string
  /** Whether the viewer is limited to students sharing their classrooms (not
   *  an admin or principal) — the empty search prompt says so for them. */
  narrowSearch?: boolean
}) {
  const recent = isStudent ? 0 : recentReportCardCount(viewerId)
  return (
    <section id="report-cards" aria-busy="true">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[2.25rem]">
          <div className="icon-chip w-8 h-8 flex-shrink-0 bg-gradient-to-br from-rose-400 to-pink-600">
            <Award size={15} className="relative z-10 text-white" />
          </div>
          <h2 className="min-w-0 flex-1 font-display text-[1.125rem] sm:text-[1.25rem] font-bold leading-tight text-slate-900 break-words">
            Report cards
          </h2>
          {isStudent && (
            <span className="keep-round flex-shrink-0 inline-flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-full text-xs font-bold border shadow-sm bg-white/80 border-white/80 text-slate-600" aria-hidden>
              View
              <ChevronDown size={14} />
            </span>
          )}
        </div>
      </div>

      {!isStudent && (
        <div className="glass-card -mx-4 sm:mx-0 rounded-none sm:rounded-[1.5rem] px-0 sm:px-5 py-3 sm:py-5">
          <div className="space-y-4">
            <div className="flex gap-1 p-1 mx-3 sm:mx-0 bg-slate-100 rounded-xl w-fit">
              <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white shadow text-slate-800">
                <UserIcon size={12} /> Individual
              </span>
              <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-500">
                <Table2 size={12} /> Class marks
              </span>
            </div>
            <div className="space-y-3 px-3 sm:px-0">
              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm">
                <Search size={16} className="text-slate-400 flex-shrink-0" />
                <div className="h-5 flex items-center flex-1 min-w-0"><div className="skeleton h-3 w-48 max-w-full rounded" /></div>
              </div>
              {recent > 0 ? <RecentReportCardsSkeleton rows={recent} /> : <SearchPrompt narrow={narrowSearch} />}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
