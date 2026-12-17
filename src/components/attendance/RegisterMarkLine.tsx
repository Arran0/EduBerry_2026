'use client'

// "Marked by <name>, <time>" under a register, or the class teacher's name
// with "Not marked yet" while nobody has marked the day. "edited" once someone
// other than the first marker changed it. From attendance_records.marked_by,
// which the force_marked_by trigger sets to whoever really saved.

import React, { useEffect, useState } from 'react'
import { CheckCircle2, CircleDashed } from 'lucide-react'
import { RegisterMark, describeRegisterMark, fetchAttendanceTimezone, fetchRegisterMarks } from '@/lib/attendance'

export function RegisterMarkText({ mark, timezone, className = '' }: { mark: RegisterMark; timezone?: string | null; className?: string }) {
  const { marked, text } = describeRegisterMark(mark, timezone)
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${marked ? 'text-slate-500' : 'text-amber-700'} ${className}`}>
      {marked ? <CheckCircle2 size={12} className="flex-shrink-0 text-emerald-600" /> : <CircleDashed size={12} className="flex-shrink-0" />}
      <span className="truncate">{text}</span>
    </span>
  )
}

/** Loads and shows the line for one homeroom and day; reloads when `refreshKey` changes. */
export default function RegisterMarkLine({ homeroomId, date, refreshKey = 0, className = '' }: {
  homeroomId: string
  date: string
  refreshKey?: number
  className?: string
}) {
  const [mark, setMark] = useState<RegisterMark | null>(null)
  const [timezone, setTimezone] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([fetchRegisterMarks(date, [homeroomId]), fetchAttendanceTimezone()]).then(([marks, tz]) => {
      if (!live) return
      setMark(marks.get(homeroomId) ?? null)
      setTimezone(tz)
    })
    return () => { live = false }
  }, [homeroomId, date, refreshKey])

  if (!mark) return null
  return <RegisterMarkText mark={mark} timezone={timezone} className={`text-[11.5px] ${className}`} />
}
