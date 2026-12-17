'use client'

/**
 * The class register's camera button (attendance_qr_cards.sql, from EdZee
 * 0093): a student's
 * card marks them in this class, today. The scanner sees the child and picks
 * Present, Late, Half day or Absent, or marks Present at once.
 */

import React, { useCallback, useState } from 'react'
import dynamic from 'next/dynamic'
import { identifyQr, recordScan, useCanScan, type ScanRequest } from '@/lib/attendanceQr'
import { ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from '@/lib/attendance'
import { ScanButton, type ScanAction, type ScanDone, type ScanPlan } from './ScanSheet'

const ScanSheet = dynamic(() => import('./ScanSheet'), { ssr: false })

const ACTIONS: ScanAction[] = [
  { key: 'present', label: 'Present', tone: 'green' },
  { key: 'late', label: 'Late', tone: 'amber' },
  { key: 'half_day', label: 'Half day', tone: 'orange' },
  { key: 'absent', label: 'Absent', tone: 'red' },
]

const clock = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

export default function RegisterScan({
  homeroomId, homeroomName, show, onMarked, buttonClassName,
}: {
  homeroomId: string
  homeroomName: string
  /** Only for today's register. */
  show: boolean
  /** A child was marked: their id and the mark. */
  onMarked: (studentId: string, status: AttendanceStatus) => void
  buttonClassName?: string
}) {
  const can = useCanScan(show)
  const [open, setOpen] = useState(false)

  const plan = useCallback(async (token: string): Promise<ScanPlan> => {
    const r = await identifyQr(token)
    if (!r.ok) return { ok: false, title: 'Not recorded', message: r.message }
    const p = r.person
    const person = { id: p.id, name: p.name, avatarUrl: p.avatar_url, detail: p.homerooms?.map(h => h.name).join(', ') || null }
    if (p.kind !== 'student') {
      return { ok: false, title: p.name, person: { ...person, detail: p.detail }, message: 'This is a staff card. The class register marks its students.' }
    }
    const here = p.homerooms?.find(h => h.id === homeroomId)
    if (!here) {
      const elsewhere = p.homerooms?.map(h => h.name).join(', ')
      return { ok: false, title: p.name, person, loud: true, message: elsewhere ? `Not in ${homeroomName}. In ${elsewhere}.` : `Not in ${homeroomName}.` }
    }
    const now = here.status
      ? `Marked ${ATTENDANCE_STATUS_LABELS[here.status as AttendanceStatus] ?? here.status} today`
      : 'Not marked yet today'
    return {
      ok: true,
      person,
      now,
      note: here.on_leave ? 'On approved leave today. A mark here replaces the leave’s mark.' : null,
      actions: ACTIONS,
      suggested: 'present',
    }
  }, [homeroomId, homeroomName])

  const perform = useCallback(async (token: string, p: Extract<ScanPlan, { ok: true }>, action: string): Promise<ScanDone> => {
    const o = await recordScan(token, null, { requested: action as ScanRequest, homeroomId })
    const label = ATTENDANCE_STATUS_LABELS[action as AttendanceStatus] ?? action
    if (o.kind === 'refused') return { ok: false, message: o.message }
    onMarked(p.person.id, action as AttendanceStatus)
    return { ok: true, title: label, detail: `${homeroomName} · ${clock()}`, tone: ACTIONS.find(a => a.key === action)?.tone }
  }, [homeroomId, homeroomName, onMarked])

  if (!show || !can) return null
  return (
    <>
      <ScanButton onClick={() => setOpen(true)} label={`Scan QR cards for ${homeroomName}`} className={buttonClassName} />
      {open && (
        <ScanSheet
          title={homeroomName}
          subtitle="Students' QR cards, for today"
          autoHint="Marks Present as soon as a card is read"
          autoKey="qr-auto-register"
          plan={plan}
          perform={perform}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
