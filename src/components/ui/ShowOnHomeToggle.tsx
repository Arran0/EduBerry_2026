'use client'

import React from 'react'
import { Home } from 'lucide-react'

interface ShowOnHomeToggleProps {
  /** Whether the home page shows this section. */
  shown: boolean
  onToggle: () => void
  /** What the section is called, for the label: "classrooms", "the task calendar". */
  what: string
}

/** The bare home glyph beside a section's title that puts the section on the
 *  home page or takes it off: bright blue when shown, grey when not. */
export default function ShowOnHomeToggle({ shown, onToggle, what }: ShowOnHomeToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`keep-round inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
        shown ? 'text-sky-500 hover:text-sky-600' : 'text-slate-300 hover:text-slate-400'
      }`}
      title={shown ? 'Shown on the home page. Click to hide.' : 'Not shown on the home page. Click to show.'}
      aria-pressed={shown}
      aria-label={shown ? `Hide ${what} on the home page` : `Show ${what} on the home page`}
    >
      <Home size={13} />
    </button>
  )
}
