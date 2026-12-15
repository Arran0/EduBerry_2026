'use client'

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Search } from 'lucide-react'
import { CBSE_SUBJECTS, searchSubjects } from '@/lib/cbseSubjects'

const field =
  'w-full h-9 bg-white border border-[#E4E1D8] pl-9 pr-3 text-sm text-[#18181B] placeholder:text-[#A8A29A] focus:outline-none focus:border-[#B8983C] focus:ring-1 focus:ring-[#B8983C]/25 transition-colors'

/**
 * Subject combobox with smart search over the official CBSE subject list.
 * The teacher can pick a suggestion or type any custom subject name — the
 * typed text is always the value, suggestions are just a convenience.
 */
export default function SubjectPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (next: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const wrapRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Close the dropdown when clicking outside.
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node
      if (wrapRef.current?.contains(target) || listRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  // Drawn on the page, not inside the field: the new-exam sheet's scrolling
  // body would otherwise clip the suggestions. Opens upward near the bottom.
  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      const below = window.innerHeight - rect.bottom
      const above = below < 240 && rect.top > below
      setPos({
        position: 'fixed',
        left: rect.left,
        width: rect.width,
        zIndex: 9999,
        ...(above ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  const matches = searchSubjects(value)
  const trimmed = value.trim()
  const isCustom =
    trimmed.length > 0 &&
    !CBSE_SUBJECTS.some(s => s.toLowerCase() === trimmed.toLowerCase())

  const pick = (s: string) => {
    onChange(s)
    setOpen(false)
  }

  return (
    <div ref={wrapRef} className="relative">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A1A1AA] pointer-events-none" />
      <input
        className={field}
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        placeholder="Search CBSE subjects or type your own"
      />

      {open && (matches.length > 0 || isCustom) && typeof document !== 'undefined' && createPortal(
        <div ref={listRef} style={pos} className="bg-white border border-[#E4E1D8] shadow-lg overflow-hidden max-h-60 overflow-y-auto">
          {matches.map(s => {
            const selected = s.toLowerCase() === trimmed.toLowerCase()
            return (
              <button
                key={s}
                type="button"
                onClick={() => pick(s)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm text-left text-[#27272A] hover:bg-[#F4F2EC]"
              >
                <span className="truncate">{s}</span>
                {selected && <Check size={14} className="text-[#B8983C] shrink-0" />}
              </button>
            )
          })}
          {isCustom && (
            <div className="px-3 py-2 text-xs text-[#A1A1AA] border-t border-[#EAE7DF]">
              Using custom subject “{trimmed}”
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
