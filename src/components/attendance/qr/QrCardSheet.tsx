'use client'

// ID-card QRs for a whole group at once: a class's students, the staff, or the
// support staff (who have no phone). Printed on A4, eight cards a page; an
// admin or the principal can replace one person's lost card from here.

import React, { useEffect, useMemo, useState } from 'react'
import { Loader2, Printer, RefreshCw } from 'lucide-react'
import { SmoothHeight } from '@/components/ui/Grow'
import { fetchAllHomerooms, type Homeroom } from '@/lib/homerooms'
import { fetchAttendanceSheet, fetchAllTrackedStaff } from '@/lib/attendance'
import { fetchSupportStaff } from '@/lib/supportStaff'
import { canPrintStaffCards, fetchQrToken, reissueQr, type PersonKind } from '@/lib/attendanceQr'
import QrImage from './QrImage'

type Person = { kind: PersonKind; id: string; name: string; sub: string; token: string | null; error?: string }

async function tokensFor(people: Omit<Person, 'token'>[]): Promise<Person[]> {
  const out: Person[] = []
  // A few at a time: a class is 40 cards, the staff room 80.
  for (let i = 0; i < people.length; i += 8) {
    const batch = await Promise.all(people.slice(i, i + 8).map(async p => ({ ...p, ...(await fetchQrToken(p.kind, p.id)) })))
    out.push(...batch)
  }
  return out
}

export default function QrCardSheet({ canReissue, schoolName }: { canReissue: boolean; schoolName: string }) {
  const [homerooms, setHomerooms] = useState<Homeroom[]>([])
  const [group, setGroup] = useState('')
  const [people, setPeople] = useState<Person[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  // Staff and support staff cards check their holder in: an admin's or the principal's to print.
  const [staffCards, setStaffCards] = useState(false)
  useEffect(() => { fetchAllHomerooms().then(setHomerooms); canPrintStaffCards().then(setStaffCards) }, [])

  const options = useMemo(() => [
    ...(staffCards ? [{ value: 'support', label: 'Support staff' }, { value: 'staff', label: 'All staff' }] : []),
    ...homerooms.map(h => ({ value: `homeroom:${h.id}`, label: `Class ${h.name}` })),
  ], [homerooms, staffCards])

  const load = async (value: string) => {
    setGroup(value)
    setPeople(null)
    if (!value) return
    setLoading(true)
    let list: Omit<Person, 'token'>[] = []
    if (value === 'support') {
      list = (await fetchSupportStaff({ activeOnly: true })).map(s => ({ kind: 'support' as const, id: s.id, name: s.full_name, sub: s.designation || 'Support staff' }))
    } else if (value === 'staff') {
      list = (await fetchAllTrackedStaff()).map(s => ({ kind: 'staff' as const, id: s.id, name: s.full_name ?? 'Staff', sub: s.role }))
    } else {
      const hr = homerooms.find(h => `homeroom:${h.id}` === value)
      const today = new Date().toISOString().slice(0, 10)
      list = (await fetchAttendanceSheet(value.slice(9), today)).map(r => ({ kind: 'student' as const, id: r.student.id, name: r.student.full_name ?? 'Student', sub: hr?.name ?? '' }))
    }
    setPeople(await tokensFor(list.sort((a, b) => a.name.localeCompare(b.name))))
    setLoading(false)
  }

  const reissue = async (p: Person) => {
    if (!window.confirm(`Replace ${p.name}'s card? Their old card stops working at once.`)) return
    setBusyId(p.id)
    const r = await reissueQr(p.kind, p.id)
    setPeople(prev => prev?.map(x => x.id === p.id ? { ...x, token: r.token ?? x.token, error: r.error } : x) ?? null)
    setBusyId(null)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <select
          value={group}
          onChange={e => void load(e.target.value)}
          aria-label="Whose cards"
          className="h-10 px-3 rounded-lg bg-white ring-1 ring-slate-900/[0.1] text-[13.5px] min-w-[14rem]"
        >
          <option value="">Choose whose cards…</option>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button
          onClick={() => window.print()}
          disabled={!people?.length}
          className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-slate-900 text-white text-[13px] font-semibold disabled:opacity-40"
        >
          <Printer size={14} /> Print {people?.length ? `${people.length} cards` : 'cards'}
        </button>
        <p className="text-[12px] text-slate-500 basis-full">
          Each card holds a card number, never the person&apos;s details. Print on card stock and cut, or stick on the ID card.
        </p>
      </div>

      {/* A row of cards in grey while they are made, then the real ones fade
          in as the panel eases to their height (design language, "grow").
          On paper the sheet takes its own height, not the screen's. */}
      <SmoothHeight className="print:!h-auto">
      {loading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 print:hidden" aria-busy="true" aria-label="Making the cards">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-xl ring-1 ring-slate-900/[0.12] bg-white p-3 flex flex-col items-center">
              <div className="skeleton h-2.5 w-24 rounded" />
              <div className="skeleton w-[132px] h-[132px] rounded-lg my-2" />
              <div className="skeleton h-3.5 w-28 rounded" />
              <div className="skeleton h-3 w-16 rounded mt-1" />
            </div>
          ))}
        </div>
      )}

      {people && people.length === 0 && <p className="text-[13px] text-slate-500 animate-fade-in">Nobody in that group.</p>}

      {people && people.length > 0 && (
        <div className="qr-card-sheet grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 print:grid-cols-2 print:gap-4 animate-fade-in">
          {people.map(p => (
            <div key={`${p.kind}-${p.id}`} className="break-inside-avoid rounded-xl ring-1 ring-slate-900/[0.12] bg-white p-3 flex flex-col items-center text-center">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 truncate max-w-full">{schoolName}</p>
              {p.token ? <QrImage value={p.token} size={132} label={`QR card for ${p.name}`} className="my-2" /> : <span className="my-2 text-[12px] text-red-700">{p.error ?? 'No card'}</span>}
              <p className="text-[13.5px] font-semibold text-slate-900 leading-tight">{p.name}</p>
              <p className="text-[11.5px] text-slate-500 capitalize">{p.sub}</p>
              {canReissue && p.token && (
                <button onClick={() => void reissue(p)} disabled={busyId === p.id}
                  className="print:hidden mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-500 hover:text-slate-900">
                  {busyId === p.id ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Replace lost card
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      </SmoothHeight>
    </div>
  )
}
