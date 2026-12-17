'use client'

import React from 'react'

// ============================================================
// Placeholders for the timetable while its code or its week loads, drawn at
// the real sections' sizes so the loaded ones grow from them with no jump
// (design language, "grow"). Nothing but React is imported, so the page shell
// can show them without pulling in the timetable kit.
// ============================================================

const SK = 'skeleton !rounded'

/**
 * One week as the student and staff views draw it: the heading row with its
 * Export button, then the day tabs and period list on a phone, or the week
 * table from sm up.
 */
export function TimetableWeekSkeleton({ days = 5, periods = 8 }: { days?: number; periods?: number }) {
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading timetable">
      <div className="flex items-end justify-between gap-x-3 gap-y-2 flex-wrap">
        <div className="min-w-0 flex-1 basis-[200px] space-y-1.5 pb-0.5">
          <div className={`${SK} h-[19px] sm:h-[21px] w-40`} />
          <div className={`${SK} h-3 w-52`} />
        </div>
        <div className="skeleton h-9 w-[92px] !rounded-full" />
      </div>
      <TimetableGridSkeleton days={days} periods={periods} />
    </div>
  )
}

/** The read-only week grid alone: day tabs and a period list on a phone, the
 *  table from sm up — the same rows and paddings as TimetableGrid. */
export function TimetableGridSkeleton({ days = 5, periods = 8 }: { days?: number; periods?: number }) {
  const rows = Array.from({ length: periods }, (_, i) => i)
  const cols = Array.from({ length: days }, (_, i) => i)
  return (
    <>
      {/* ── Phone: one day ── */}
      <div className="sm:hidden space-y-2">
        <div className="skeleton h-11 w-full !rounded-full" />
        <div className="fx-card fx-bleed divide-y divide-[#F0ECE3]">
          {rows.map((i) => (
            <div key={i} className="flex items-stretch gap-3 px-3 py-2.5">
              <div className="w-[4.5rem] flex-shrink-0 space-y-1.5 py-0.5">
                <div className={`${SK} h-3.5 w-14`} />
                <div className={`${SK} h-3 w-16`} />
              </div>
              <div className="flex-1 min-w-0 space-y-1.5 py-0.5">
                <div className={`${SK} h-3.5 ${i % 3 === 1 ? 'w-1/3' : 'w-1/2'}`} />
                <div className={`${SK} h-3 w-2/3`} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── sm up: the week ── */}
      <div className="hidden sm:block fx-card overflow-hidden">
        <div className="flex bg-[#F7F5F0]">
          <div className="w-24 lg:w-28 flex-shrink-0 p-2"><div className={`${SK} h-3.5 w-12`} /></div>
          {cols.map((c) => (
            <div key={c} className="flex-1 p-2 border-l border-[#EEEAE1] flex justify-center">
              <div className={`${SK} h-3.5 w-10`} />
            </div>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r} className="flex border-t border-[#EEEAE1]">
            <div className="w-24 lg:w-28 flex-shrink-0 p-2 space-y-1.5">
              <div className={`${SK} h-3 w-14`} />
              <div className={`${SK} h-2.5 w-16`} />
            </div>
            {cols.map((c) => (
              <div key={c} className="flex-1 p-1 border-l border-[#EEEAE1]">
                <div className={`skeleton h-12 !rounded-[6px] ${(r + c) % 4 === 3 ? 'opacity-0' : ''}`} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}

/** The admin workspace while it loads: the deck (picker row and the four
 *  editor tiles), the view switch, and the grid's sheet. */
export function TimetableWorkspaceSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading timetable">
      <section className="fx-deck fx-bleed min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-3 sm:px-4 pt-3 pb-2.5">
          <div className="min-w-0 flex-1 basis-[280px] lg:max-w-[24rem]">
            <div className="skeleton h-10 w-full !rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-4 gap-1.5 sm:gap-2 px-2.5 sm:px-3 pb-2.5 sm:pb-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="fx-tile min-w-0 flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 px-1 py-2.5 sm:p-3">
              <div className="skeleton w-8 h-8 sm:w-9 sm:h-9 flex-shrink-0" />
              <div className="min-w-0 w-full sm:flex-1 flex flex-col items-center sm:items-start gap-1.5">
                <div className={`${SK} h-3 w-12 sm:w-20`} />
                <div className={`hidden sm:block ${SK} h-2.5 w-28`} />
              </div>
            </div>
          ))}
        </div>
      </section>
      <TimetableSheetSkeleton />
    </div>
  )
}

/** The view switch and the grid's sheet — the whole school's classes down the
 *  side — for the part of the workspace below a deck that is already drawn. */
export function TimetableSheetSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading timetable">
      <div className="flex justify-center sm:justify-start">
        <div className="skeleton h-10 w-full sm:w-[360px] !rounded-full" />
      </div>
      <section className="fx-card fx-bleed min-w-0 p-2 sm:p-3 space-y-1">
        {Array.from({ length: 9 }, (_, r) => (
          <div key={r} className="flex gap-1">
            <div className="w-20 sm:w-28 flex-shrink-0 p-1.5 space-y-1.5">
              <div className={`${SK} h-3 w-14`} />
              {r > 0 && <div className={`${SK} h-2.5 w-16`} />}
            </div>
            {Array.from({ length: 5 }, (_, c) => (
              <div key={c} className="flex-1 min-w-0">
                <div className={`skeleton ${r === 0 ? 'h-6' : 'h-12'} !rounded-[6px] ${r > 0 && (r + c) % 4 === 3 ? 'opacity-0' : ''}`} />
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  )
}
