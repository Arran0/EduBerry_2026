'use client'

/* Grow from the skeleton (docs: design language, "Loading: grow from the
   skeleton").

   Nothing on a page appears at its full size out of nowhere, and nothing
   jumps when its data arrives. A section that loads shows a skeleton first;
   when the real content replaces it, the section starts at the skeleton's
   size and eases to the real one while the content fades in. A section that
   appears where there was nothing (a notice, a hint) grows from zero height.

   - SmoothHeight: wraps a place whose content changes size (a skeleton
     swapped for the real thing, a list that gets longer) and eases its height
     to whatever the content needs.
   - GrowIn: shows or hides a block by growing it from, or folding it to,
     zero height.

   The loaded content's root gets `animate-fade-in` so it fades as it grows. */

import React, { useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

/** One ease and pace for every grow, so the whole app moves alike. */
export const GROW_MS = 480
export const GROW_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const GROW_EASE_ARRAY = [0.22, 1, 0.36, 1] as const

interface SmoothHeightProps {
  children: React.ReactNode
  className?: string
}

/**
 * Eases its own height to its content's. The first measure sets the height
 * without animating; every change after it (the skeleton becoming the real
 * content) animates. It clips its top and bottom only while it is moving, so
 * shadows and pop-ups inside are never cut off at rest.
 */
export function SmoothHeight({ children, className = '' }: SmoothHeightProps) {
  const inner = useRef<HTMLDivElement>(null)
  const last = useRef<number | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  const [moving, setMoving] = useState(false)
  const reduceMotion = useReducedMotion()

  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const measure = () => {
      const h = el.getBoundingClientRect().height
      if (last.current !== null && Math.abs(last.current - h) > 0.5 && !reduceMotion) setMoving(true)
      last.current = h
      setHeight(h)
    }
    measure()
    // Absent in old browsers and in tests: the box then just sizes to fit.
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [reduceMotion])

  return (
    <div
      className={className}
      style={{
        height,
        // Clip top and bottom only, and with clip-path rather than overflow:
        // side shadows and full-bleed rows still show, and sticky headers
        // inside keep sticking while it moves.
        clipPath: moving ? 'inset(0 -100vmax)' : undefined,
        transition: reduceMotion ? undefined : `height ${GROW_MS}ms ${GROW_EASE}`,
      }}
      onTransitionEnd={e => { if (e.target === e.currentTarget) setMoving(false) }}
    >
      {/* flow-root: a first or last child's margin stays inside the measured box. */}
      <div ref={inner} className="relative flow-root">{children}</div>
    </div>
  )
}

interface GrowInProps {
  show: boolean
  children: React.ReactNode
  className?: string
  /** False to grow the height only, without fading: for glass that uses
   *  backdrop-filter, which Chrome draws black while its opacity changes. */
  fade?: boolean
}

/** Shows a block by growing it from zero height (fading in), and hides it by
 *  folding it back, so what is around it moves smoothly instead of jumping.
 *  It clips only while it moves, so shadows and bleeds show at rest. */
export function GrowIn({ show, children, className = '', fade = true }: GrowInProps) {
  const reduceMotion = useReducedMotion()
  return (
    <AnimatePresence initial={false}>
      {show && <GrowInBox fade={fade} reduceMotion={!!reduceMotion} className={className}>{children}</GrowInBox>}
    </AnimatePresence>
  )
}

function GrowInBox({ children, className, fade, reduceMotion }: { children: React.ReactNode; className: string; fade: boolean; reduceMotion: boolean }) {
  const [settled, setSettled] = useState(reduceMotion)
  return (
    <motion.div
      initial={reduceMotion ? false : { height: 0, opacity: fade ? 0 : 1 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: fade ? 0 : 1 }}
      transition={{ duration: GROW_MS / 1000, ease: GROW_EASE_ARRAY }}
      onAnimationStart={() => setSettled(false)}
      onAnimationComplete={() => setSettled(true)}
      style={{ overflow: settled ? 'visible' : 'hidden' }}
      className={className}
    >
      {children}
    </motion.div>
  )
}
