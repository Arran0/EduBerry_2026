'use client'

import React, { forwardRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'

/** The banner's glide: slow, and easing out so it settles rather than stops. */
export const BANNER_SLIDE_IN = { duration: 1.3, ease: [0.16, 1, 0.3, 1] } as const

interface BannerSlideProps {
  children: React.ReactNode
  className?: string
}

/**
 * A page banner's slot. It is laid out at the banner's full height from the
 * first frame, so nothing under it ever moves; the banner glides down into it
 * from under the navbar. Only a transform runs, so the page is never re-laid
 * out while it moves, which keeps it smooth on low-end phones.
 *
 * It used to wait for the banner's settings and image, then grow from height
 * 0 on a spring: everything below jumped down once it arrived and bounced as
 * the spring overshot.
 */
const BannerSlide = forwardRef<HTMLDivElement, BannerSlideProps>(function BannerSlide({ children, className = '' }, ref) {
  const reduceMotion = useReducedMotion()
  return (
    <div ref={ref} className={`relative overflow-hidden ${className}`}>
      <motion.div
        initial={reduceMotion ? false : { y: '-100%' }}
        animate={{ y: 0 }}
        transition={BANNER_SLIDE_IN}
        style={{ willChange: 'transform' }}
      >
        {children}
      </motion.div>
    </div>
  )
})

export default BannerSlide
