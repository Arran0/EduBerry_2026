'use client'

// ─────────────────────────────────────────────────────────────────────────────
// The fee module's skeletons (design language, "Loading: grow from the
// skeleton").
//
// Each one is the real screen's frame — the same decks, sheets, heading rows
// and number of rows — with shimmering blocks where the words and figures go,
// so the real screen grows from it instead of jumping. Kept apart from the
// screens themselves, which load lazily: a skeleton has to be on the page
// before the screen's code is.
// ─────────────────────────────────────────────────────────────────────────────

import React from 'react'
import { BarChart3, UsersRound } from 'lucide-react'
import { SmoothHeight } from '@/components/ui/Grow'
import { FeeDeck } from '@/components/fees/glass'

/**
 * SmoothHeight that hands a phone's page gutter back to its content. It clips
 * while it moves, and a sheet that runs edge to edge (`fx-bleed`) reaches into
 * the gutter — so the gutter is made part of the box and nothing is cut off.
 * `deck` is the narrower gutter inside a deck's body.
 */
export function SmoothBleed({ gutter = 'page', children }: {
  gutter?: 'page' | 'deck'
  children: React.ReactNode
}) {
  const [out, pad] = gutter === 'page' ? ['max-sm:-mx-4', 'max-sm:px-4'] : ['max-sm:-mx-2.5', 'max-sm:px-2.5']
  return (
    <SmoothHeight className={out}>
      <div className={pad}>{children}</div>
    </SmoothHeight>
  )
}

/** One shimmering block, sat in a line box of the text it stands for. */
function Bar({ line = 'h-[18px]', className }: { line?: string; className: string }) {
  return (
    <div className={`${line} flex items-center min-w-0`}>
      <div className={`skeleton max-w-full ${className}`} />
    </div>
  )
}

/** A filter capsule's place. */
const CAPSULE = 'skeleton h-9 rounded-full flex-shrink-0'

/**
 * A row list on its sheet: the heading row and `rows` rows, two lines each,
 * the figure on the right. `bare` leaves the sheet off, for a list that sits
 * inside a panel that already is one.
 */
export function ListSkeleton({ rows = 6, bare = false, className = '' }: {
  rows?: number
  bare?: boolean
  className?: string
}) {
  const body = (
    <>
      <div className="hidden sm:flex items-center gap-3 px-3.5 py-2 bg-[#F7F5F0] border-b border-[#EEEAE1]">
        <div className="flex-1"><Bar line="h-4" className="h-2.5 w-16" /></div>
        <Bar line="h-4" className="h-2.5 w-12" />
        <Bar line="h-4" className="h-2.5 w-14" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3.5 py-2.5 border-b border-[#F0ECE3] last:border-b-0"
             style={{ '--sk-delay': `${i * 70}ms` } as React.CSSProperties}>
          <div className="flex-1 min-w-0">
            <Bar className="h-3 w-40" />
            <Bar line="h-4" className="h-2.5 w-56" />
          </div>
          <div className="hidden sm:block skeleton h-5 w-16 rounded-full flex-shrink-0" />
          <div className="flex flex-col items-end flex-shrink-0">
            <Bar className="h-3 w-16" />
            <Bar line="h-4" className="h-2.5 w-10" />
          </div>
        </div>
      ))}
    </>
  )
  if (bare) return <div aria-busy="true">{body}</div>
  return (
    <div className={`fx-card fx-bleed min-w-0 overflow-hidden ${className}`} aria-busy="true">
      {body}
    </div>
  )
}

/**
 * The Bills and Students tabs: the deck, the search, the filter capsules, the
 * line that says what matched, and the list.
 */
export function DeckSkeleton({ rows = 6, filters = 5 }: { rows?: number; filters?: number }) {
  return (
    <FeeDeck>
      <div className="px-1 pb-2.5 space-y-2" aria-busy="true">
        <div className="skeleton h-10 rounded-full" />
        <div className="flex flex-wrap items-center gap-1.5">
          <div className={`${CAPSULE} w-[124px]`} />
          {Array.from({ length: filters - 1 }, (_, i) => (
            <div key={i} className={`${CAPSULE} w-[92px] max-sm:hidden`} />
          ))}
        </div>
      </div>
      <div className="px-1.5 pb-2">
        <Bar line="h-[19px]" className="h-3 w-44" />
      </div>
      <ListSkeleton rows={rows} className="!mx-0 sm:!mx-0 max-sm:!border-x" />
    </FeeDeck>
  )
}

/** The month chart and the by-fee list, inside their deck. */
export function ChartSkeleton() {
  return (
    <div className="grid gap-2.5 sm:gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] items-start" aria-busy="true">
      <div className="fx-card p-3.5 sm:p-4 min-w-0">
        <div className="flex items-center justify-between gap-3 mb-3">
          <Bar line="h-5" className="h-3 w-36" />
          <div className="skeleton h-6 w-28" />
        </div>
        <div className="h-[176px] flex items-end gap-1.5 sm:gap-2">
          {[38, 62, 50, 74, 44, 82, 58, 66, 40, 70, 54, 46].map((h, i) => (
            <div key={i} className="skeleton flex-1" style={{ height: `${h}%`, '--sk-delay': `${i * 40}ms` } as React.CSSProperties} />
          ))}
        </div>
        <div className="mt-2.5"><Bar line="h-[17px]" className="h-2.5 w-64" /></div>
      </div>
      <div className="fx-card min-w-0">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#EEEAE1]">
          <Bar line="h-5" className="h-3 w-20" />
          <Bar line="h-5" className="h-2.5 w-24" />
        </div>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="px-3 py-1.5 border-b border-[#F2EEE6] last:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <Bar className="h-3 w-28" />
              <Bar className="h-3 w-16" />
            </div>
            <div className="mt-1 flex items-center gap-2">
              <div className="skeleton flex-1 h-[4px] rounded-full" />
              <Bar line="h-4" className="h-2.5 w-24" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** The class-wise sheet: its heading row, a few classes and the total. */
export function ClassTableSkeleton({ rows = 6 }: { rows?: number }) {
  const line = (i: number, head = false) => (
    <div key={i} className={`grid grid-cols-[minmax(0,1fr)_80px_96px] sm:grid-cols-[minmax(0,1fr)_96px_72px_140px_96px] gap-3 px-2.5 py-1.5
                             border-b border-[#EEEAE1] last:border-b-0 ${head ? 'bg-[#F7F5F0]' : ''}`}
         style={{ '--sk-delay': `${i * 60}ms` } as React.CSSProperties}>
      <Bar className={`${head ? 'h-2.5' : 'h-3'} w-20`} />
      <Bar className="h-2.5 w-12 ml-auto" />
      <div className="max-sm:hidden"><Bar className="h-2.5 w-10 ml-auto" /></div>
      <Bar className="h-2.5 w-24 ml-auto" />
      <div className="max-sm:hidden"><Bar className="h-2.5 w-16 ml-auto" /></div>
    </div>
  )
  return (
    <div className="fx-card overflow-hidden" aria-busy="true">
      {line(0, true)}
      {Array.from({ length: rows }, (_, i) => line(i + 1))}
      {line(rows + 1, true)}
    </div>
  )
}

/** The Reports tab: both decks and the row of more reports. */
export function ReportsSkeleton({ more = 5 }: { more?: number }) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <FeeDeck title="Collection by month" icon={BarChart3}><ChartSkeleton /></FeeDeck>
      <FeeDeck title="Class-wise overdue" icon={UsersRound}><ClassTableSkeleton /></FeeDeck>
      <div>
        <div className="mb-2"><Bar line="h-[19px]" className="h-3 w-24" /></div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {Array.from({ length: more }, (_, i) => (
            <div key={i} className="fx-tile flex items-center gap-2.5 p-2.5">
              <div className="skeleton w-8 h-8 rounded-xl flex-shrink-0" />
              <Bar className="h-3 w-20" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** One of the Collection tab's figure tiles. */
function TileSkeleton({ dark }: { dark?: boolean }) {
  const shade = dark ? 'bg-white/10' : 'bg-slate-100'
  return (
    <div className={`${dark ? 'fx-tile-dark' : 'fx-tile'} min-w-0 p-3 sm:p-3.5 flex flex-col gap-2`}>
      <div className="h-[16.5px] flex items-center"><div className={`h-2.5 w-20 max-w-full animate-pulse ${shade}`} /></div>
      <div className={`h-[26px] w-28 max-w-full animate-pulse ${shade}`} />
      <div className="h-4 flex items-center"><div className={`h-2.5 w-24 max-w-full animate-pulse ${shade}`} /></div>
    </div>
  )
}

/**
 * The Collection tab before the viewer's permissions are known: the four
 * figures, the switch, and the section it will open on.
 */
export function CollectionSkeleton({ section }: { section: 'bills' | 'students' | 'reports' }) {
  return (
    <div aria-busy="true">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 mb-4 sm:mb-5">
        <TileSkeleton dark /><TileSkeleton /><TileSkeleton /><TileSkeleton />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3 sm:mb-4">
        <div className="skeleton h-10 rounded-full max-sm:w-full sm:w-[300px]" />
        <div className="skeleton h-9 w-[118px] rounded-full ml-auto max-sm:hidden" />
      </div>
      <SectionSkeleton section={section} />
    </div>
  )
}

/** One Collection section while its code or its rows load. */
export function SectionSkeleton({ section }: { section: 'bills' | 'students' | 'reports' }) {
  if (section === 'reports') return <ReportsSkeleton />
  return <DeckSkeleton filters={section === 'bills' ? 5 : 3} rows={section === 'bills' ? 6 : 8} />
}

/** A titled panel's frame with `rows` lines in it. */
function PanelSkeleton({ rows }: { rows: number }) {
  return (
    <div className="fx-card fx-bleed min-w-0">
      <div className="flex items-center gap-2 px-3.5 min-h-[44px] py-2 border-b border-[#EEEAE1]">
        <Bar className="h-3 w-20" />
        <div className="skeleton h-[26px] w-16 rounded-full ml-auto" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-3.5 py-2.5 border-b border-[#F0ECE2] last:border-b-0"
             style={{ '--sk-delay': `${i * 70}ms` } as React.CSSProperties}>
          <Bar line="h-5" className="h-3 w-28" />
          <div className="skeleton h-5 w-16 rounded-full" />
        </div>
      ))}
    </div>
  )
}

/**
 * Pricing: the buttons for what is charged besides the grid, the three panels
 * that shape it, the issue bar, and the grid. A phone is only told the tab is
 * a laptop's, so it gets that card's frame.
 */
export function FeeGridSkeleton() {
  return (
    <div className="pb-8" aria-busy="true">
      <div className="sm:hidden fx-card p-5 flex flex-col items-center gap-2">
        <div className="skeleton w-10 h-10 rounded-full" />
        <Bar line="h-5" className="h-3 w-40" />
        <Bar line="h-4" className="h-2.5 w-60" />
        <Bar line="h-4" className="h-2.5 w-48" />
      </div>
      <div className="max-sm:hidden">
        <div className="flex flex-wrap items-center gap-1.5 mb-3 sm:mb-4">
          {[96, 72, 128, 116, 84].map((w, i) => (
            <div key={i} className={CAPSULE} style={{ width: w }} />
          ))}
        </div>
        <div className="grid gap-3 lg:grid-cols-3 items-start">
          <PanelSkeleton rows={3} />
          <PanelSkeleton rows={4} />
          <PanelSkeleton rows={4} />
        </div>
        <div className="mt-3 fx-card p-3.5 flex flex-wrap items-center gap-2">
          <div className="skeleton h-9 w-[220px] rounded-full" />
          <div className={`${CAPSULE} w-[110px]`} />
          <div className={`${CAPSULE} w-[110px]`} />
          <div className={`${CAPSULE} w-[128px] ml-auto`} />
        </div>
        <div className="mt-5">
          <Bar line="h-6" className="h-3.5 w-24" />
          <div className="mb-2.5"><Bar line="h-[17px]" className="h-2.5 w-[420px]" /></div>
          <ListSkeleton rows={8} className="!mx-0" />
        </div>
      </div>
    </div>
  )
}

/** One student's account: the four figures, then bills and receipts. */
export function AccountSkeleton() {
  return (
    <div className="space-y-3 sm:space-y-4" aria-busy="true">
      <div className="fx-card mb-3 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#EEEAE1]">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="px-3 py-2.5 bg-white">
              <div className="h-[20px] w-20 max-w-full bg-slate-100 animate-pulse" />
              <div className="h-[12px] w-14 max-w-full bg-slate-100 animate-pulse mt-1" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2 items-start">
        <div className="fx-card fx-bleed min-w-0">
          <div className="flex items-center gap-2 px-3.5 min-h-[44px] py-2 border-b border-[#EEEAE1]">
            <Bar className="h-3 w-12" />
            <Bar className="h-2.5 w-36 ml-auto" />
          </div>
          <ListSkeleton bare rows={4} />
        </div>
        <div className="fx-card fx-bleed min-w-0">
          <div className="flex items-center gap-2 px-3.5 min-h-[44px] py-2 border-b border-[#EEEAE1]">
            <Bar className="h-3 w-16" />
          </div>
          <ListSkeleton bare rows={3} />
        </div>
      </div>
    </div>
  )
}

/**
 * A fee screen's frame (FeeScreen) before the viewer's permissions are known:
 * the way back, the title row, and the account under it.
 */
export function FeeScreenSkeleton({ children }: { children: React.ReactNode }) {
  return (
    <div data-page-theme="fees" className="overflow-x-clip" style={{ minHeight: '100vh' }} aria-busy="true">
      <div className="w-full mx-auto max-w-7xl 2xl:max-w-[1600px] px-4 sm:px-6 lg:px-8 pt-3 sm:pt-6 pb-12">
        <div className="skeleton h-8 w-[104px] rounded-full mb-3" />
        <div className="flex items-center gap-3 mb-4 sm:mb-5">
          <div className="skeleton w-11 h-11 rounded-full flex-shrink-0" />
          <div className="min-w-0 space-y-1.5">
            <div className="skeleton h-5 w-48 max-w-full" />
            <div className="skeleton h-3 w-56 max-w-full" />
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}

/**
 * A student's own fee screen below the banner while it loads: the dark slab,
 * then the list of what to pay.
 */
export function HeroSkeleton() {
  return (
    <div className="fx-tile-dark p-5 sm:p-6 lg:p-7" aria-busy="true">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div className="min-w-0 space-y-2.5">
          <div className="h-3 w-40 bg-white/10 animate-pulse" />
          <div className="h-[2.4rem] sm:h-[3.1rem] w-52 max-w-full bg-white/10 animate-pulse" />
          <div className="h-4 w-44 bg-white/10 animate-pulse" />
        </div>
        <div className="h-12 w-full sm:w-[220px] rounded-full bg-white/10 animate-pulse" />
      </div>
      <div className="mt-6">
        <div className="h-[5px] w-full bg-white/10" />
        <div className="h-3 w-40 mt-2.5 bg-white/10 animate-pulse" />
      </div>
    </div>
  )
}
