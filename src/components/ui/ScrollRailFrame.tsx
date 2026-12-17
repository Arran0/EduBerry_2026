'use client'

import React, { useEffect, useRef, useState } from 'react'

interface ScrollRailFrameProps {
  /** The scroll box inside the frame, whose position the rail shows. */
  scrollRef: React.RefObject<HTMLDivElement | null>
  children: React.ReactNode
  className?: string
}

/**
 * A bordered frame around an in-page scroll box, with a rail down its right
 * edge that is always visible while the box can scroll: the thumb's length is
 * how much of the list is in view, its place how far down it is. Phones hide
 * native scrollbars until a scroll starts, so without this a box of buttons
 * reads as the whole list.
 */
export default function ScrollRailFrame({ scrollRef, children, className = '' }: ScrollRailFrameProps) {
  const [rail, setRail] = useState<{ size: number; at: number } | null>(null)

  // The box can be swapped for another element (a loading grid for the
  // loaded one), so after each render follow whichever element the ref holds,
  // re-subscribing only when it changed.
  const sub = useRef<{ el: HTMLDivElement | null; stop: () => void } | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (sub.current?.el === el) return
    sub.current?.stop()
    sub.current = { el, stop: () => {} }
    if (!el) { setRail(null); return }
    let frame = 0
    const measure = () => {
      frame = 0
      const max = el.scrollHeight - el.clientHeight
      if (max <= 1) { setRail(null); return }
      const size = Math.max(0.12, el.clientHeight / el.scrollHeight)
      const at = Math.min(1, Math.max(0, el.scrollTop / max))
      setRail(prev => (prev && prev.size === size && prev.at === at ? prev : { size, at }))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    el.addEventListener('scroll', schedule, { passive: true })
    // Rows are revealed and resized after mount; the list's length is what
    // the thumb's size reads, so follow both.
    const resize = new ResizeObserver(schedule)
    resize.observe(el)
    const mutate = new MutationObserver(schedule)
    mutate.observe(el, { childList: true, subtree: true })
    sub.current.stop = () => {
      el.removeEventListener('scroll', schedule)
      resize.disconnect()
      mutate.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  })
  useEffect(() => () => { sub.current?.stop(); sub.current = null }, [])

  return (
    <div className={`relative rounded-[1.25rem] border-2 border-slate-300/70 bg-white/45 ${className}`}>
      {children}
      {rail && (
        <div aria-hidden className="pointer-events-none absolute right-1.5 top-3 bottom-3 w-1.5 rounded-full bg-slate-300/45">
          <div
            className="absolute inset-x-0 rounded-full bg-slate-500/80"
            style={{ height: `${rail.size * 100}%`, top: `${rail.at * (1 - rail.size) * 100}%` }}
          />
        </div>
      )}
    </div>
  )
}
