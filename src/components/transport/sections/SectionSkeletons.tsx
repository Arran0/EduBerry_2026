/**
 * The transport hub's sections while their code loads: the same panels,
 * headers and rows at the real sizes, so the real section grows from them
 * with no jump (design language, "grow from the skeleton").
 *
 * Plain blocks on the glass panel's material. No motion of their own: the
 * real GlassPanel slides in when it replaces them.
 */

import type { ReactNode } from 'react'

/** A glass panel's frame with a header like GlassPanel's (chip, eyebrow, title). */
function PanelSkeleton({ header = true, actions, children }: {
  header?: boolean
  /** Widths of the pills on the header's right, as Tailwind classes. */
  actions?: string[]
  children: ReactNode
}) {
  return (
    <div className="relative">
      <div className="lg-deck lg-panel lg-bleed">
        {header && (
          <div className="relative z-[3] flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 sm:px-5 pt-3 sm:pt-4 pb-2.5 sm:pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="skeleton w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex-shrink-0" />
              <div className="space-y-1.5">
                <div className="skeleton h-2.5 w-20 rounded" />
                <div className="skeleton h-[1.1rem] sm:h-[1.3rem] w-36 sm:w-44 rounded" />
              </div>
            </div>
            {actions && (
              <div className="flex items-center gap-2">
                {actions.map((w, i) => <div key={i} className={`skeleton h-8 rounded-full ${w}`} />)}
              </div>
            )}
          </div>
        )}
        <div className={`relative z-[3] px-2 sm:px-3 pb-2 sm:pb-3 ${header ? '' : 'pt-2 sm:pt-3'}`}>
          {children}
        </div>
      </div>
    </div>
  )
}

/** Rows of a list inside a content card. */
function Rows({ count, h }: { count: number; h: string }) {
  return (
    <div className="space-y-1.5 p-2">
      {Array.from({ length: count }, (_, i) => <div key={i} className={`skeleton rounded-xl ${h}`} />)}
    </div>
  )
}

/** Operations: toolbar, the fleet map, today's trips beside Needs attention, bus fees. */
export function OperationsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="flex flex-nowrap items-center justify-between gap-2">
        <div className="skeleton h-10 w-[214px] sm:w-[290px] rounded-full" />
        <div className="skeleton h-10 w-[104px] sm:w-[178px] rounded-full flex-shrink-0" />
      </div>

      <PanelSkeleton header={false}>
        <div className="skeleton rounded-[18px] h-[260px] sm:h-[320px] md:h-[420px] lg:h-[min(54vh,36rem)]" />
      </PanelSkeleton>

      <PanelSkeleton actions={['w-[150px] sm:w-[210px]']}>
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
          <div className="lg-content xl:col-span-8">
            <div className="px-3.5 py-3 xl:px-5 xl:py-4 border-b border-slate-200/70 space-y-2.5">
              <div className="skeleton h-6 w-40 rounded" />
              <div className="skeleton h-3 w-full rounded-full" />
              <div className="skeleton h-3 w-56 rounded" />
            </div>
            <div className="flex items-center justify-between px-3.5 xl:px-5 pt-2.5 pb-1">
              <div className="skeleton h-2.5 w-20 rounded" />
              <div className="skeleton h-2.5 w-14 rounded" />
            </div>
            <div className="px-1.5 sm:px-2 pb-1.5 sm:pb-2">
              <Rows count={3} h="h-14" />
            </div>
          </div>
          <div className="lg-content xl:col-span-4">
            <div className="px-3.5 sm:px-4 pt-3 sm:pt-4 pb-2">
              <div className="skeleton h-2.5 w-28 rounded" />
            </div>
            <Rows count={2} h="h-16" />
          </div>
        </div>
      </PanelSkeleton>

      <PanelSkeleton actions={['w-[92px]', 'w-[84px] sm:w-[138px]']}>
        <div className="lg-content p-3.5 xl:p-5">
          <div className="skeleton h-7 xl:h-8 w-32 rounded" />
          <div className="skeleton h-3 w-64 max-w-full rounded mt-2" />
          <div className="skeleton mt-3 sm:mt-4 h-[170px] sm:h-[200px] rounded-xl" />
        </div>
      </PanelSkeleton>
    </div>
  )
}

/** Configuration: the six-figure strip, routes, buses and drivers, connections. */
export function ConfigurationSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <PanelSkeleton header={false}>
        <div className="lg-content grid grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="px-3 py-2 sm:px-4 sm:py-2.5 space-y-1.5">
              <div className="skeleton h-5 sm:h-6 w-10 rounded" />
              <div className="skeleton h-2.5 w-14 rounded" />
              <div className="hidden sm:block skeleton h-2.5 w-20 rounded" />
            </div>
          ))}
        </div>
      </PanelSkeleton>

      <PanelSkeleton>
        <div className="px-0.5 pb-2 sm:pb-3">
          <div className="skeleton h-10 rounded-full" />
        </div>
        <div className="space-y-3">
          <div className="skeleton h-40 rounded-[18px]" />
          <div className="skeleton h-80 rounded-[18px]" />
        </div>
      </PanelSkeleton>

      <PanelSkeleton>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {[0, 1].map(i => (
            <div key={i} className="lg-content p-3 sm:p-4">
              <div className="flex items-center justify-between">
                <div className="skeleton h-2.5 w-20 rounded" />
                <div className="skeleton h-8 w-24 rounded-full" />
              </div>
              <div className="skeleton h-8 rounded-full mt-2.5" />
              <div className="mt-2 space-y-1">
                {[0, 1, 2, 3, 4].map(j => <div key={j} className="skeleton h-9 rounded-xl" />)}
              </div>
            </div>
          ))}
        </div>
      </PanelSkeleton>

      <PanelSkeleton>
        <div className="grid grid-cols-3 lg:grid-cols-5 gap-1.5 sm:gap-2.5">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton h-[72px] sm:h-[62px] rounded-[18px]" />)}
        </div>
      </PanelSkeleton>
    </div>
  )
}

/** A popup panel's body while its code loads: a header row and a few cards. */
export function PopupPanelSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="flex items-center justify-between gap-2">
        <div className="skeleton h-4 w-40 rounded" />
        <div className="skeleton h-9 w-28 rounded-full" />
      </div>
      {[0, 1, 2].map(i => <div key={i} className="skeleton h-24 rounded-[18px]" />)}
    </div>
  )
}

/** A small settings form's body while its code loads: two fields and a button. */
export function PopupFormSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      {[0, 1].map(i => (
        <div key={i} className="space-y-1.5">
          <div className="skeleton h-3 w-24 rounded" />
          <div className="skeleton h-10 rounded-xl" />
        </div>
      ))}
      <div className="flex justify-end">
        <div className="skeleton h-9 w-24 rounded-full" />
      </div>
    </div>
  )
}
