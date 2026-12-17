import { useCallback, useEffect, useRef, useState } from 'react'

interface UseAutoLoadMoreOptions {
  /** Total number of items available. */
  total: number
  /** Number of items visible up front. */
  initialCount: number
  /** Items to reveal per load. */
  step: number
  /** How long to wait before an unattended auto-load fires. */
  intervalMs: number
  /** Space to leave below the newly revealed content when auto-scrolling,
   *  matching the container's own scroll-padding-bottom (so the row that
   *  ends up at the bottom edge keeps room for its shadow to bleed into). */
  bottomBufferPx: number
}

interface UseAutoLoadMoreResult {
  visibleCount: number
  hasMore: boolean
  /** Attach to the scrollable list — used to auto-scroll newly revealed items into view. */
  containerRef: React.RefObject<HTMLDivElement | null>
  /** Call from a "Load more" button. */
  loadMore: () => void
  /** Attach to the scrollable container's onScroll — resets the auto-load
   *  countdown, and once paused reveals more as the user nears the bottom. */
  handleScroll: () => void
  /** Attach to the container's onWheel, onTouchStart and onPointerDown: the
   *  user taking hold of the list stops the auto-advance for good. */
  handleInteract: () => void
}

/** How long the auto-advance takes to glide a new row into view. Slow and
 *  eased at both ends, so it reads as a drift rather than a jump. */
const GLIDE_MS = 1600
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2

/**
 * Drives a "load `step` more" list that also auto-advances on a timer. The
 * first time the user takes hold of the list (scroll, wheel, touch, click)
 * the auto-advance stops for good; from then on the next row is revealed as
 * they scroll near the bottom. It also stops once everything is revealed.
 */
export function useAutoLoadMore({ total, initialCount, step, intervalMs, bottomBufferPx }: UseAutoLoadMoreOptions): UseAutoLoadMoreResult {
  const [visibleCount, setVisibleCount] = useState(() => Math.min(initialCount, total))
  const containerRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoScrollingRef = useRef(false)
  const pausedRef = useRef(false)
  const glideRef = useRef(0)
  // Once the user has loaded past the first page, `initialCount` (e.g. a
  // resize changing the column count) and `total` (async data arriving)
  // should stop rewriting visibleCount — only clamp it if the list shrinks.
  const pastFirstPageRef = useRef(false)

  const hasMore = visibleCount < total

  // `total` starts at 0 while classrooms are still loading, and `initialCount`
  // changes with the live column count (see useGridColumns) — keep the first
  // page in sync with both until the user actually advances past it.
  useEffect(() => {
    if (pastFirstPageRef.current) {
      setVisibleCount(prev => Math.min(prev, total))
      return
    }
    setVisibleCount(Math.min(initialCount, total))
  }, [total, initialCount])

  const reveal = useCallback(() => {
    pastFirstPageRef.current = true
    setVisibleCount(prev => Math.min(prev + step, total))
  }, [step, total])

  // Glide newly revealed cards into view — but not for the first page, which
  // is already on screen (only fires once we've gone past initialCount), and
  // not once the user has taken over (they are scrolling it themselves).
  //
  // We measure the actual last card and scroll by exactly enough to clear it
  // plus bottomBufferPx, which always leaves the same shadow-bleed room CSS
  // scroll-padding reserves for it. The glide is our own animation, not
  // `behavior: 'smooth'` (too quick to read as calm, and its interplay with
  // scroll-snap varies by browser): snapping is lifted while it runs and put
  // back once it lands on the row boundary.
  useEffect(() => {
    if (visibleCount <= initialCount || pausedRef.current) return
    const el = containerRef.current
    if (!el) return
    const lastCard = el.lastElementChild as HTMLElement | null
    if (!lastCard) return
    const elRect = el.getBoundingClientRect()
    const cardRect = lastCard.getBoundingClientRect()
    const overflowBelow = cardRect.bottom - elRect.bottom
    if (overflowBelow <= 0) return
    const maxScrollTop = el.scrollHeight - el.clientHeight
    const from = el.scrollTop
    const to = Math.min(maxScrollTop, from + overflowBelow + bottomBufferPx)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    autoScrollingRef.current = true
    const snap = el.style.scrollSnapType
    el.style.scrollSnapType = 'none'
    const done = () => {
      glideRef.current = 0
      el.style.scrollSnapType = snap
      // The last programmatic scroll event, and any re-snap from putting
      // snapping back, land after this frame.
      window.setTimeout(() => { autoScrollingRef.current = false }, 300)
    }
    if (reduce) { el.scrollTop = to; done(); return }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS)
      el.scrollTop = from + (to - from) * easeInOutSine(t)
      if (t < 1) glideRef.current = requestAnimationFrame(step)
      else done()
    }
    glideRef.current = requestAnimationFrame(step)
    return () => { if (glideRef.current) { cancelAnimationFrame(glideRef.current); done() } }
  }, [visibleCount, initialCount, bottomBufferPx])

  const clearTimer = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
  }, [])

  const armTimer = useCallback(() => {
    clearTimer()
    if (pausedRef.current || visibleCount >= total) return
    timerRef.current = setTimeout(reveal, intervalMs)
  }, [clearTimer, intervalMs, reveal, total, visibleCount])

  // (Re-)arm whenever the visible count changes — covers both auto-loads and manual ones.
  useEffect(() => {
    armTimer()
    return clearTimer
  }, [armTimer, clearTimer])

  const loadMore = useCallback(() => {
    reveal()
  }, [reveal])

  const handleInteract = useCallback(() => {
    pausedRef.current = true
    clearTimer()
    if (glideRef.current) { cancelAnimationFrame(glideRef.current); glideRef.current = 0 }
    const el = containerRef.current
    if (el) el.style.scrollSnapType = ''
    autoScrollingRef.current = false
  }, [clearTimer])

  const handleScroll = useCallback(() => {
    if (autoScrollingRef.current) return
    // A scroll we didn't make is the user's: the scrollbar, a key, a swipe.
    handleInteract()
    const el = containerRef.current
    if (el && visibleCount < total && el.scrollHeight - el.scrollTop - el.clientHeight < 24) reveal()
  }, [handleInteract, reveal, total, visibleCount])

  return { visibleCount, hasMore, containerRef, loadMore, handleScroll, handleInteract }
}
