'use client'

/* Grow from the skeleton (docs: design language, "Loading: grow from the
   skeleton"; the skill `smooth-skeleton`).

   Nothing on a page appears at its full size out of nowhere, and nothing
   jumps when its data arrives. A section that loads shows a skeleton first;
   when the real content replaces it, the two cross-fade over 0.7 s
   while the section eases from the skeleton's height to the real one. A
   section that appears where there was nothing (a notice, a hint) grows from
   zero height.

   - SmoothHeight: wraps a place whose content changes size (a skeleton
     swapped for the real thing, a list that gets longer). It eases its height
     to the content's, and when a skeleton inside it is replaced it keeps a
     still copy of the skeleton on top, fading out, while the content fades in.
   - SkeletonSized: wraps an empty state ("No records") inside a SmoothHeight,
     so it takes the height the skeleton had and nothing shrinks.
   - GrowIn: shows or hides a block by growing it from, or folding it to,
     zero height. */

import React, { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

/** One pace and ease for every skeleton swap and grow, so the whole app moves
 *  alike: slow and soft, easing in and out, never a jump (the founder,
 *  18 Dec 2026: "slower and smoother and soft fade entry, everywhere"). */
export const GROW_MS = 700
export const GROW_EASE = 'cubic-bezier(0.37, 0, 0.63, 1)'
const GROW_EASE_ARRAY = [0.37, 0, 0.63, 1] as const

/** What counts as a skeleton inside a SmoothHeight. */
const SKELETON_SELECTOR = '.skeleton, .animate-pulse, [aria-busy="true"]'

/** The height the skeleton had, for an empty state to keep. */
const SkeletonHeight = createContext<number | null>(null)

interface SmoothHeightProps {
  children: React.ReactNode
  className?: string
}

/**
 * Eases its own height to its content's. The first measure sets the height
 * without animating; every change after it (the skeleton becoming the real
 * content) animates. It clips its top and bottom only while it is moving, so
 * shadows and pop-ups inside are never cut off at rest.
 *
 * The cross-fade needs no wiring at the call site: after every render it
 * notes whether a skeleton is showing and keeps a copy of it; the render that
 * removes it lays that copy over the new content and fades it out.
 */
export function SmoothHeight({ children, className = '' }: SmoothHeightProps) {
  const inner = useRef<HTMLDivElement>(null)
  const ghostLayer = useRef<HTMLDivElement>(null)
  const last = useRef<number | null>(null)
  const skeletonCopy = useRef<HTMLElement | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  const [moving, setMoving] = useState(false)
  const [skeletonHeight, setSkeletonHeight] = useState<number | null>(null)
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

  // After every render: is a skeleton showing? If it just went, cross-fade.
  // No dependency list on purpose; setSkeletonHeight only changes state when
  // the height does, so it cannot loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = inner.current
    const layer = ghostLayer.current
    if (!el || !layer) return
    const showing = !!el.querySelector(SKELETON_SELECTOR)
    if (showing) {
      skeletonCopy.current = el.cloneNode(true) as HTMLElement
      const h = el.getBoundingClientRect().height
      setSkeletonHeight(prev => (prev !== null && Math.abs(prev - h) < 0.5 ? prev : h))
      return
    }
    const copy = skeletonCopy.current
    skeletonCopy.current = null
    if (!copy || reduceMotion || typeof el.animate !== 'function') return
    copy.removeAttribute('id')
    copy.setAttribute('aria-hidden', 'true')
    layer.replaceChildren(copy)
    const timing = { duration: GROW_MS, easing: GROW_EASE }
    copy.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, fill: 'forwards' })
      .onfinish = () => { if (copy.parentNode === layer) layer.removeChild(copy) }
    el.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  })

  return (
    <div
      className={`relative ${className}`}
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
      <SkeletonHeight.Provider value={skeletonHeight}>
        <div ref={inner} className="relative flow-root">{children}</div>
      </SkeletonHeight.Provider>
      {/* The outgoing skeleton's copy, fading out over the new content. */}
      <div ref={ghostLayer} aria-hidden className="pointer-events-none absolute inset-x-0 top-0" />
    </div>
  )
}

/**
 * An empty state that keeps the skeleton's size. Inside a SmoothHeight that
 * showed a skeleton, it is at least as tall as that skeleton was, with its
 * content centred, so "nothing here" replaces the placeholder without the
 * section shrinking.
 */
export function SkeletonSized({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const h = useContext(SkeletonHeight)
  return (
    <div className={`flex flex-col justify-center ${className}`} style={{ minHeight: h ?? undefined }}>
      {children}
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
  /** A slower, softer grow for a block that should drift in (the empty-week
   *  notice); defaults to the app-wide half second. */
  durationMs?: number
  ease?: readonly [number, number, number, number]
}

/** Shows a block by growing it from zero height (fading in), and hides it by
 *  folding it back, so what is around it moves smoothly instead of jumping.
 *  It clips only while it moves, so shadows and bleeds show at rest. */
export function GrowIn({ show, children, className = '', fade = true, durationMs = GROW_MS, ease = GROW_EASE_ARRAY }: GrowInProps) {
  const reduceMotion = useReducedMotion()
  return (
    <AnimatePresence initial={false}>
      {show && <GrowInBox fade={fade} reduceMotion={!!reduceMotion} className={className} durationMs={durationMs} ease={ease}>{children}</GrowInBox>}
    </AnimatePresence>
  )
}

function GrowInBox({ children, className, fade, reduceMotion, durationMs, ease }: { children: React.ReactNode; className: string; fade: boolean; reduceMotion: boolean; durationMs: number; ease: readonly [number, number, number, number] }) {
  const [settled, setSettled] = useState(reduceMotion)
  return (
    <motion.div
      initial={reduceMotion ? false : { height: 0, opacity: fade ? 0 : 1 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: fade ? 0 : 1 }}
      transition={{ duration: durationMs / 1000, ease: [...ease] }}
      onAnimationStart={() => setSettled(false)}
      onAnimationComplete={() => setSettled(true)}
      style={{ overflow: settled ? 'visible' : 'hidden' }}
      className={className}
    >
      {children}
    </motion.div>
  )
}
