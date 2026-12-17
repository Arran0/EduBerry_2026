'use client'

import React from 'react'

/**
 * "OD" beside a Present mark that an approved On Duty application made, so a
 * person away on school duty never reads as simply in class. Every screen that
 * shows someone present uses this one tag (records carry `od` from withOnDuty
 * in lib/attendance).
 */
export default function OdTag({ className = '' }: { className?: string }) {
  return (
    <span
      title="Present on approved On Duty (OD)"
      aria-label="On Duty"
      className={`inline-flex items-center flex-shrink-0 px-1.5 py-[1px] rounded-full text-[9.5px] font-bold leading-none tracking-wide text-teal-700 bg-teal-50 ring-1 ring-teal-600/20 ${className}`}
    >
      OD
    </span>
  )
}
