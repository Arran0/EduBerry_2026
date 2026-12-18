/* Scroll chaining for in-page scroll boxes (the home cards, the exam list,
   the classroom buttons): once a box reaches its top or bottom, the rest of
   the same swipe or wheel turn scrolls what is around it.

   Browsers latch a gesture to the box it started in, so on their own they
   only hand over on the *next* swipe, and `overscroll-behavior: contain`
   (which these boxes used to carry) never hands over at all. With a mouse or
   trackpad a box marked `.scroll-chain` gets `overscroll-behavior: none`
   (globals.css) and this module moves the outer scroller itself, mid-turn.
   On a touch screen the browser's own hand-over stays on for a swipe that
   starts at the box's end, and this module moves the outer scroller, finger
   for finger with a short glide after a flick, only when the box reaches its
   end partway through a swipe.

   Every listener is passive: nothing here can delay the browser's own
   scrolling, which matters on low-end phones. Modals and sheets keep their
   `overscroll-contain` and are not marked, so they never move the page. */

const CHAIN_SELECTOR = '.scroll-chain, .ann-scroll, .slim-scroll'

function scrolls(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false
  const oy = getComputedStyle(el).overflowY
  return oy === 'auto' || oy === 'scroll'
}

/** Whether `el` can move further in the direction of `dy` (positive = down). */
function canMove(el: Element, dy: number): boolean {
  if (dy > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1
  if (dy < 0) return el.scrollTop > 0
  return false
}

/** The scroller that takes over from `inner`: the nearest scrolling ancestor
 *  that can still move that way, stopping at one that contains its own
 *  overscroll (a modal body), or the page. */
function outerFor(inner: Element, dy: number): Element | null {
  let el = inner.parentElement
  while (el && el !== document.body && el !== document.documentElement) {
    if (scrolls(el)) {
      if (canMove(el, dy)) return el
      const ob = getComputedStyle(el).overscrollBehaviorY
      if (ob === 'contain' || ob === 'none') return null
    }
    el = el.parentElement
  }
  const page = document.scrollingElement ?? document.documentElement
  return canMove(page, dy) ? page : null
}

function innerFor(target: EventTarget | null): Element | null {
  const el = target instanceof Element ? target.closest(CHAIN_SELECTOR) : null
  return el && scrolls(el) ? el : null
}

/** Moves a scroller at once: the page's CSS asks for smooth scrolling, which
 *  would turn each finger step into an animation that the next one cuts off. */
function nudge(el: Element, dy: number): void {
  el.scrollBy({ top: dy, behavior: 'instant' })
}

let installed = false

export function installScrollChain(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  // ── Wheel and trackpad ───────────────────────────────────────────────────
  window.addEventListener('wheel', (e: WheelEvent) => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    const inner = innerFor(e.target)
    if (!inner) return
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * inner.clientHeight : e.deltaY
    if (canMove(inner, dy)) return
    const outer = outerFor(inner, dy)
    if (outer) nudge(outer, dy)
  }, { passive: true })

  // ── Touch ────────────────────────────────────────────────────────────────
  let inner: Element | null = null
  let outer: Element | null = null
  let startX = 0
  let startY = 0
  let lastY = 0
  let axis: 'x' | 'y' | null = null
  let chainDir = 0
  // Which ways the box could still move when the finger landed. A swipe that
  // starts at the box's end is the browser's to hand over (natively, with its
  // own momentum); the script takes over only from a box that was moving.
  let couldDown = false
  let couldUp = false
  let velocity = 0 // px per ms, positive = content moving down
  let lastT = 0
  let glide = 0

  const stopGlide = () => { if (glide) { cancelAnimationFrame(glide); glide = 0 } }

  window.addEventListener('touchstart', (e: TouchEvent) => {
    stopGlide()
    inner = e.touches.length === 1 ? innerFor(e.target) : null
    outer = null
    if (!inner) return
    startX = e.touches[0].clientX
    startY = lastY = e.touches[0].clientY
    axis = null
    couldDown = canMove(inner, 1)
    couldUp = canMove(inner, -1)
    velocity = 0
    lastT = e.timeStamp
  }, { passive: true })

  window.addEventListener('touchmove', (e: TouchEvent) => {
    if (!inner || e.touches.length !== 1) return
    const { clientX: x, clientY: y } = e.touches[0]
    if (axis === null) {
      if (Math.abs(x - startX) < 6 && Math.abs(y - startY) < 6) return
      // A sideways swipe is the card deck's, not a scroll.
      axis = Math.abs(x - startX) > Math.abs(y - startY) ? 'x' : 'y'
    }
    if (axis === 'x') return
    const dy = lastY - y
    lastY = y
    if (dy === 0) return
    // Turning back lets the box scroll again (the browser moves it natively).
    if (outer && Math.sign(dy) !== chainDir && canMove(inner, dy)) outer = null
    if (!outer && canMove(inner, dy)) return
    if (!outer) {
      if ((dy > 0 && !couldDown) || (dy < 0 && !couldUp)) { inner = null; return }
      outer = outerFor(inner, dy)
      chainDir = Math.sign(dy)
    }
    if (!outer) return
    nudge(outer, dy)
    const dt = Math.max(1, e.timeStamp - lastT)
    lastT = e.timeStamp
    velocity = 0.8 * (dy / dt) + 0.2 * velocity
  }, { passive: true })

  const end = (e: TouchEvent) => {
    const target = outer
    inner = null
    outer = null
    // A flick keeps going and slows, as a native scroll would.
    if (!target || e.timeStamp - lastT > 80 || Math.abs(velocity) < 0.1) return
    let v = velocity * 16
    const step = () => {
      v *= 0.95
      if (Math.abs(v) < 0.5) { glide = 0; return }
      nudge(target, v)
      glide = requestAnimationFrame(step)
    }
    glide = requestAnimationFrame(step)
  }
  window.addEventListener('touchend', end, { passive: true })
  window.addEventListener('touchcancel', end, { passive: true })
}
