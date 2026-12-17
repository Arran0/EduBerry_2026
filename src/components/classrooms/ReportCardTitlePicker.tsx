'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, Plus, Search, Trash2, X } from 'lucide-react'
import {
  DEFAULT_REPORT_CARD_TITLES,
  fetchAllReportCardTitles,
  createReportCardTitle,
  deleteReportCardTitle,
} from '@/lib/classrooms'
import { askConfirm } from '@/components/ui/sheet'

export const CREATE_HINT = 'Only a coordinator, principal or admin can add a new title.'

interface ReportCardTitlePickerProps {
  value: string | null
  onChange: (value: string | null) => void
  userId: string
  /** Whether the viewer may add a new title. Only a coordinator, principal or
   *  admin may (supabase-migrations/report_card_titles_coordinators_add.sql);
   *  a teacher picks from the titles that exist and is told who can add one. */
  allowStaffCreate?: boolean
  placeholder?: string
  className?: string
  /** Shows a remove button on each suggestion (admin only). Removing a title
   *  takes it out of the suggestions; assessments tagged with it keep it. */
  canDelete?: boolean
}

/** Smart search input + dropdown for choosing a report card title. Users can
 *  type to filter; if the typed text doesn't match any existing title an
 *  "Add new tag …" option appears for those allowed to add one. Selecting a value writes back via
 *  onChange; clearing the input writes null. */
export default function ReportCardTitlePicker({
  value,
  onChange,
  userId,
  allowStaffCreate = false,
  placeholder,
  className,
  canDelete = false,
}: ReportCardTitlePickerProps) {
  const [titles, setTitles] = useState<string[]>([...DEFAULT_REPORT_CARD_TITLES])
  const [query, setQuery] = useState(value ?? '')
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetchAllReportCardTitles().then(setTitles)
  }, [])

  // Keep input in sync when parent changes value externally.
  useEffect(() => {
    setQuery(value ?? '')
  }, [value])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return titles
    return titles.filter(t => t.toLowerCase().includes(q))
  }, [titles, query])

  const exactMatch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return titles.some(t => t.toLowerCase() === q)
  }, [titles, query])

  const reposition = () => {
    if (!inputRef.current) return
    const rect = inputRef.current.getBoundingClientRect()
    setPos({
      position: 'fixed',
      top: rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      zIndex: 9999,
    })
  }

  useEffect(() => {
    if (!open) return
    reposition()
    const onScroll = () => reposition()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        inputRef.current && !inputRef.current.contains(e.target as Node) &&
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleSelect = (title: string) => {
    setQuery(title)
    onChange(title)
    setOpen(false)
  }

  const handleCreate = async () => {
    const trimmed = query.trim()
    if (!trimmed || creating) return
    setCreating(true)
    const ok = await createReportCardTitle(trimmed, userId)
    if (ok) {
      setTitles(prev => prev.includes(trimmed) ? prev : [...prev, trimmed])
      onChange(trimmed)
      setOpen(false)
    }
    setCreating(false)
  }

  const handleDelete = async (title: string) => {
    setOpen(false)
    const confirmed = await askConfirm({
      title: `Remove “${title}” from the suggestions?`,
      body: 'Assessments already tagged with it keep the tag, and their marks stay on the report card. It can be added again by typing it.',
      confirmLabel: 'Remove',
      danger: true,
    })
    if (!confirmed) return
    if (await deleteReportCardTitle(title)) setTitles(prev => prev.filter(t => t !== title))
  }

  const dropdown = open ? (
    <div
      ref={dropdownRef}
      style={pos}
      className="bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-64 overflow-y-auto"
    >
      {filtered.length === 0 && !query.trim() && (
        <p className="px-3 py-2 text-xs text-slate-400">No tags yet.</p>
      )}
      {filtered.map(t => (
        <div
          key={t}
          className={`flex items-center transition-colors ${
            value === t
              ? 'bg-indigo-50 text-indigo-700'
              : 'hover:bg-slate-50 text-slate-700'
          }`}
        >
          <button
            type="button"
            onMouseDown={() => handleSelect(t)}
            className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 text-left text-sm"
          >
            <Bookmark size={12} className="flex-shrink-0 opacity-60" />
            <span className="truncate">{t}</span>
          </button>
          {canDelete && (
            <button
              type="button"
              onMouseDown={(e) => { e.preventDefault(); handleDelete(t) }}
              title={`Remove “${t}” from the suggestions`}
              aria-label={`Remove ${t} from the suggestions`}
              className="flex-shrink-0 mr-1 p-1.5 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition-colors"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      ))}
      {!exactMatch && query.trim() && !allowStaffCreate && (
        <p className="px-3 py-2 text-xs text-slate-500 border-t border-slate-100">
          {CREATE_HINT}
        </p>
      )}
      {!exactMatch && query.trim() && allowStaffCreate && (
        <button
          type="button"
          onMouseDown={handleCreate}
          disabled={creating}
          className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-emerald-700 bg-emerald-50/60 hover:bg-emerald-100/80 transition-colors border-t border-slate-100 disabled:opacity-60"
        >
          <Plus size={12} />
          <span>{creating ? 'Adding…' : `Add new tag “${query.trim()}”`}</span>
        </button>
      )}
    </div>
  ) : null

  return (
    <div className="relative">
      <div
        className={
          className ??
          'flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-indigo-400/50 bg-white'
        }
      >
        <Search size={13} className="text-slate-400 flex-shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
            // If user clears the input completely, propagate null up immediately.
            if (e.target.value.trim() === '') onChange(null)
          }}
          onFocus={() => { setOpen(true); reposition() }}
          placeholder={placeholder ?? (allowStaffCreate ? 'Search or create report card tag…' : 'Search report card titles…')}
          className="flex-1 bg-transparent focus:outline-none text-slate-700 placeholder:text-slate-400"
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); onChange(null); setOpen(true); inputRef.current?.focus() }}
            className="text-slate-300 hover:text-slate-500 flex-shrink-0"
            title="Clear"
          >
            <X size={12} />
          </button>
        )}
      </div>
      {typeof document !== 'undefined' && dropdown
        ? createPortal(dropdown, document.body)
        : null}
    </div>
  )
}
