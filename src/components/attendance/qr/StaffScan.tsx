'use client'

/**
 * The staff attendance report's camera button (attendance_qr_cards.sql, from
 * EdZee 0093), for an admin or the principal: a staff member's or support staff member's card
 * comes up with how their day stands, and the scanner checks them in or out,
 * or sets the day by hand. "Mark at once" checks in, then out.
 */

import React, { useCallback, useState } from 'react'
import dynamic from 'next/dynamic'
import { identifyQr, recordScan, useCanScan, type QrPerson, type ScanRequest } from '@/lib/attendanceQr'
import { ScanButton, type ScanAction, type ScanDone, type ScanPlan } from './ScanSheet'

const ScanSheet = dynamic(() => import('./ScanSheet'), { ssr: false })

const IN: ScanAction = { key: 'check_in', label: 'Check in', tone: 'green' }
const OUT: ScanAction = { key: 'check_out', label: 'Check out', tone: 'blue' }
const DAY: ScanAction[] = [
  { key: 'present', label: 'Present', tone: 'green', secondary: true },
  { key: 'late', label: 'Late', tone: 'amber', secondary: true },
  { key: 'half_day', label: 'Half day', tone: 'orange', secondary: true },
  { key: 'absent', label: 'Absent', tone: 'red', secondary: true },
]

const STATUS_LABEL: Record<string, string> = {
  present: 'Present', late: 'Late', half_day: 'Half day', absent: 'Absent', on_leave: 'On leave', e: 'Exception', on_duty: 'On duty',
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

function dayLine(t: QrPerson['today']): string {
  if (!t || (!t.check_in && !t.status)) return 'Not in yet today'
  const status = t.status ? STATUS_LABEL[t.status] ?? t.status : null
  if (!t.check_in) return `Marked ${status} today`
  return [`In ${clock(t.check_in)}`, t.check_out ? `out ${clock(t.check_out)}` : null, status].filter(Boolean).join(' · ')
}

export default function StaffScan({
  show, onMarked, buttonClassName,
}: {
  /** Today's report, for an admin or the principal. */
  show: boolean
  onMarked: () => void
  buttonClassName?: string
}) {
  const can = useCanScan(show)
  const [open, setOpen] = useState(false)

  const plan = useCallback(async (token: string): Promise<ScanPlan> => {
    const r = await identifyQr(token)
    if (!r.ok) return { ok: false, title: 'Not recorded', message: r.message }
    const p = r.person
    const person = { id: p.id, name: p.name, avatarUrl: p.avatar_url, detail: p.kind === 'support' ? `${p.detail ?? 'Support staff'} · support staff` : p.detail }
    if (p.kind === 'student') {
      return { ok: false, title: p.name, person: { ...person, detail: p.homerooms?.map(h => h.name).join(', ') }, message: 'This is a student’s card. Students are marked from their class register.' }
    }
    const t = p.today
    const suggested = !t?.check_in ? 'check_in' : !t.check_out ? 'check_out' : null
    return {
      ok: true,
      person,
      now: dayLine(t),
      note: t?.check_in && t.check_out ? 'Already checked in and out today.' : null,
      actions: [IN, OUT, ...(p.can_mark_staff ? DAY : [])],
      suggested,
    }
  }, [])

  const perform = useCallback(async (token: string, _p: Extract<ScanPlan, { ok: true }>, action: string): Promise<ScanDone> => {
    const o = await recordScan(token, null, { requested: action as ScanRequest })
    if (o.kind === 'refused') return { ok: false, message: o.message }
    onMarked()
    const time = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    if (o.kind === 'duplicate') return { ok: true, title: o.message ?? 'Already recorded', detail: time, repeat: true, tone: 'slate' }
    const what = o.action === 'check_in' ? 'Checked in' : o.action === 'check_out' ? 'Checked out' : STATUS_LABEL[o.status ?? ''] ?? 'Saved'
    const status = o.action !== 'marked' && o.status && o.status !== 'present' ? ` · ${STATUS_LABEL[o.status] ?? o.status}` : ''
    return { ok: true, title: `${what}${status}`, detail: o.message ?? time, tone: o.status === 'late' || o.status === 'half_day' ? 'amber' : 'green' }
  }, [onMarked])

  if (!show || !can) return null
  return (
    <>
      <ScanButton onClick={() => setOpen(true)} label="Scan staff QR cards" className={buttonClassName} />
      {open && (
        <ScanSheet
          title="Staff attendance"
          subtitle="Staff and support staff QR cards, for today"
          autoHint="Checks in, then out, as each card is read"
          autoKey="qr-auto-staff"
          plan={plan}
          perform={perform}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
