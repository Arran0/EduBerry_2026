'use client'

import React, { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'framer-motion'

/** The banner's entrance: slow, easing out so it settles rather than stops. */
export const BANNER_SLIDE_IN = { durationMs: 1400, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
/** Task Manager's exit: eased at both ends, slower still. */
export const BANNER_SLIDE_OUT = { durationMs: 1800, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' }

/**
 * What moves with the banner: the banner and everything after it on the page.
 * When the banner opens its container, the container moves as one piece;
 * otherwise the banner and each later sibling move together.
 */
export function bannerAndPage(banner: HTMLElement): HTMLElement[] {
  const parent = banner.parentElement
  if (parent && parent.firstElementChild === banner && parent !== document.body) return [parent]
  const els: HTMLElement[] = [banner]
  for (let el = banner.nextElementSibling; el; el = el.nextElementSibling) els.push(el as HTMLElement)
  return els
}

/** Moves `els` by the same keyframes on the compositor (Web Animations), so a
 *  busy page (data arriving, lists rendering) cannot make the motion stutter. */
export function slide(els: HTMLElement[], from: number, to: number, timing: { durationMs: number; easing: string }, keep = false): Animation[] {
  return els.map(el => el.animate(
    [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }],
    { duration: timing.durationMs, easing: timing.easing, fill: keep ? 'forwards' : 'none' },
  ))
}

interface BannerSlideProps {
  children: React.ReactNode
  className?: string
  /** False when the banner is to be shown already in place (Task Manager). */
  slideIn?: boolean
  /** A slower entrance for a page that asks for one (the attendance apps). */
  durationMs?: number
  /** How much of the banner is still hidden when the slide starts (1 = all
   *  of it). Less means the page under it starts lower and travels less,
   *  still attached to the banner. */
  from?: number
  /** The entrance's curve, when a page wants a gentler one. */
  easing?: string
}

/**
 * A page banner's place. It is laid out at the banner's full height from the
 * first frame; the banner then slides down from under the navbar and the
 * page below comes down with it, attached, as one piece. Only a transform
 * moves, so the page is laid out once.
 *
 * It used to wait for the banner's settings and image and then grow from
 * height 0 on a spring, pushing the page down and bouncing; then (briefly) the
 * banner slid inside its own box while the page stood still beneath it.
 */
const BannerSlide = forwardRef<HTMLDivElement, BannerSlideProps>(function BannerSlide({ children, className = '', slideIn = true, durationMs, from = 1, easing }, ref) {
  const box = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => box.current as HTMLDivElement)
  const reduceMotion = useReducedMotion()

  useLayoutEffect(() => {
    const el = box.current
    if (!el || !slideIn || reduceMotion) return
    const timing = { durationMs: durationMs ?? BANNER_SLIDE_IN.durationMs, easing: easing ?? BANNER_SLIDE_IN.easing }
    const anims = slide(bannerAndPage(el), -el.offsetHeight * from, 0, timing)
    return () => anims.forEach(a => a.cancel())
    // Once, on arrival: later changes to the banner do not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={box} className={`relative ${className}`}>
      {children}
    </div>
  )
})

export default BannerSlide

/**
 * A banner's photo, over its gradient. It fades in once it has loaded, so a
 * slow image never pops in; one already in the browser's cache shows at once.
 */
export function BannerImage({ src }: { src: string }) {
  const img = useRef<HTMLImageElement>(null)
  const [loaded, setLoaded] = useState(false)
  useLayoutEffect(() => {
    setLoaded(!!img.current?.complete && (img.current?.naturalWidth ?? 0) > 0)
  }, [src])
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={img}
      src={src}
      alt=""
      aria-hidden
      decoding="async"
      onLoad={() => setLoaded(true)}
      className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      style={{ opacity: loaded ? 1 : 0, transition: 'opacity 700ms ease-out' }}
    />
  )
}
