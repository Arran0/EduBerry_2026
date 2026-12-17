'use client'

import React, { useMemo, useState } from 'react'
import { Layers, Hand, Inbox } from 'lucide-react'
import type { TrayCard } from '@/lib/timetable/manual'
import type { Subject } from '@/lib/timetable'
import type { Homeroom } from '@/lib/homerooms'
import type { TimetableStaff } from '@/lib/timetable/staff'
import { INPUT_SIZED, FOCUS } from './ui'

// ============================================================
// Manual mode's tray, under the master grid: one stack of cards for every
// period not yet placed ("English · 4A ×5"). Drag a card onto a period, or on
// a phone or tablet tap a card and then tap the period. Drag a lesson out of
// the grid onto the tray to put it back. What each card is, and where it may
// go, is lib/timetable/manual.ts.
// ============================================================

interface Props {
  cards: TrayCard[]
  homerooms: Homeroom[] // the classes of the grid above
  subjects: Subject[]
  teachers: TimetableStaff[]
  groupName: (groupId: string) => string | undefined
  classLabel: (hr: Homeroom) => string
  pickedKey: string | null
  onPick: (key: string | null) => void
  onDragCard: (card: TrayCard | null) => void
  /** A lesson is being dragged out of the grid: the tray takes it back. */
  takingBack: boolean
  onTakeBack: () => void
  message: string | null
}

export default function ManualTray({
  cards, homerooms, subjects, teachers, groupName, classLabel,
  pickedKey, onPick, onDragCard, takingBack, onTakeBack, message,
}: Props) {
  const [hrFilter, setHrFilter] = useState('')
  const [teacherFilter, setTeacherFilter] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [over, setOver] = useState(false)

  const hrById = useMemo(() => new Map(homerooms.map((h) => [h.id, h])), [homerooms])
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects])
  const teacherById = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers])

  // Only the cards for the classes of this grid.
  const mine = useMemo(
    () => cards.filter((c) => c.members.some((m) => hrById.has(m.homeroomId))),
    [cards, hrById],
  )
  const periods = mine.reduce((n, c) => n + c.count * c.size, 0)

  function classesOf(c: TrayCard): string {
    return [...new Set(c.members.map((m) => {
      const hr = hrById.get(m.homeroomId)
      const base = hr ? classLabel(hr) : 'Class'
      const g = m.groupId ? groupName(m.groupId) : undefined
      return g ? `${base} ${g}` : base
    }))].join(' + ')
  }
  function label(c: TrayCard): string {
    return `${subjectById.get(c.subjectId)?.name ?? 'Lesson'} · ${classesOf(c)}`
  }

  const shown = mine
    .filter((c) => !hrFilter || c.members.some((m) => m.homeroomId === hrFilter))
    .filter((c) => !teacherFilter || c.teacherIds.includes(teacherFilter))
    .filter((c) => !subjectFilter || c.subjectId === subjectFilter)
    .sort((a, b) => label(a).localeCompare(label(b)))

  const options = (pairs: [string, string][]) => pairs.sort((a, b) => a[1].localeCompare(b[1]))
  const hrOptions = options([...new Set(mine.flatMap((c) => c.members.map((m) => m.homeroomId)))]
    .filter((id) => hrById.has(id)).map((id) => [id, classLabel(hrById.get(id)!)]))
  const teacherOptions = options([...new Set(mine.flatMap((c) => c.teacherIds))]
    .map((id) => [id, teacherById.get(id)?.full_name ?? 'Unknown']))
  const subjectOptions = options([...new Set(mine.map((c) => c.subjectId))]
    .map((id) => [id, subjectById.get(id)?.name ?? 'Lesson']))

  const filter = (value: string, set: (v: string) => void, all: string, opts: [string, string][], aria: string) => (
    <select value={value} onChange={(e) => set(e.target.value)} aria-label={aria}
      className={`${INPUT_SIZED} !h-9 sm:!h-8 !py-0 text-[12.5px] min-w-0 max-w-[12rem]`}>
      <option value="">{all}</option>
      {opts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  )

  return (
    <section
      aria-label="Unplaced periods"
      onDragOver={(e) => { if (takingBack) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (takingBack) onTakeBack() }}
      className={`mt-2 border bg-white transition-colors ${over ? 'border-indigo-400 bg-indigo-50/60' : 'border-[#DDD8CC]'}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b border-[#EEEAE1]">
        <span className="text-[13px] font-semibold text-slate-900">
          Unplaced periods <span className="font-normal text-slate-500 tabular-nums">· {periods}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {filter(hrFilter, setHrFilter, 'Every class', hrOptions, 'Filter by class')}
          {filter(teacherFilter, setTeacherFilter, 'Every teacher', teacherOptions, 'Filter by teacher')}
          {filter(subjectFilter, setSubjectFilter, 'Every subject', subjectOptions, 'Filter by subject')}
        </div>
        <span className="basis-full sm:basis-auto sm:ml-auto text-[12px] text-slate-500" aria-live="polite">
          {message
            ? <span className="text-rose-700">{message}</span>
            : takingBack
              ? 'Drop here to take the lesson out of the week.'
              : pickedKey
                ? 'Now tap a period in that class’s row. Green periods are free.'
                : 'Drag a card onto a period, or tap a card and then a period. Placed cards are pinned.'}
        </span>
      </div>

      {mine.length === 0 ? (
        <p className="flex items-center gap-2 px-3 py-4 text-[13px] text-slate-500">
          <Inbox size={15} className="text-slate-400" /> Every period of these classes is placed.
        </p>
      ) : shown.length === 0 ? (
        <p className="px-3 py-4 text-[13px] text-slate-500">No unplaced periods match the filters.</p>
      ) : (
        <ul className="flex flex-wrap gap-2 p-3 max-h-[40vh] overflow-y-auto">
          {shown.map((c) => {
            const subj = subjectById.get(c.subjectId)
            const names = c.teacherIds.map((id) => teacherById.get(id)?.full_name).filter((n): n is string => !!n)
            const picked = pickedKey === c.key
            const colour = subj?.color ?? '#52525B'
            return (
              <li key={c.key} className="relative isolate">
                {/* The stack: a card or two peeking out behind the top one. */}
                {c.count > 1 && <span aria-hidden className="absolute inset-0 translate-x-1 translate-y-1 border border-[#DDD8CC] bg-[#F7F5F1]" />}
                {c.count > 2 && <span aria-hidden className="absolute inset-0 translate-x-2 translate-y-2 border border-[#E7E2D7] bg-[#FAF8F4] -z-10" />}
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragCard(c) }}
                  onDragEnd={() => onDragCard(null)}
                  onClick={() => onPick(picked ? null : c.key)}
                  aria-pressed={picked}
                  title={`${label(c)}${names.length ? ` · ${names.join(', ')}` : ''} · ${c.count} to place`}
                  className={`relative flex min-w-[9.5rem] max-w-[16rem] items-stretch text-left bg-white border cursor-grab active:cursor-grabbing ${
                    picked ? 'border-slate-900 ring-2 ring-slate-900/70' : 'border-[#DDD8CC] hover:border-[#B8B09E]'
                  } ${FOCUS}`}
                  style={{ minWidth: c.size > 1 ? '13rem' : undefined }}
                >
                  <span className="w-1 flex-shrink-0" style={{ background: colour }} />
                  <span className="flex-1 min-w-0 px-2 py-1.5">
                    <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
                      <span className="break-words min-w-0">{label(c)}</span>
                      {c.count > 1 && <span className="ml-auto pl-1 tabular-nums text-slate-600">×{c.count}</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
                      {names.length > 0 ? <span className="break-words min-w-0">{names.join(', ')}</span> : <span>No teacher</span>}
                      {c.size > 1 && <span className="font-semibold text-slate-700">{c.size === 2 ? 'Double' : `${c.size} periods`}</span>}
                      {c.kind === 'combined' && <Layers size={11} className="text-indigo-600" aria-label="Combined classes" />}
                      {picked && <Hand size={11} className="text-slate-900" aria-label="Picked" />}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
