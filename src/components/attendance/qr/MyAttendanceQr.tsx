'use client'

// The signed-in person's own attendance QR, for Profile: shown on the phone at
// the gate, or printed for an ID card. It holds a card number, never the
// person's id; a lost card is replaced by an admin.
import React, { useEffect, useState } from 'react'
import { Printer, QrCode } from 'lucide-react'
import { fetchQrToken, type PersonKind } from '@/lib/attendanceQr'
import QrImage from './QrImage'
import { GrowIn } from '@/components/ui/Grow'

export default function MyAttendanceQr({ userId, name, role }: { userId: string; name: string; role: string }) {
  const kind: PersonKind = role === 'student' ? 'student' : 'staff'
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchQrToken(kind, userId).then(r => { setToken(r.token); setError(r.token ? null : r.error ?? 'Not available') })
  }, [kind, userId])

  const print = () => {
    if (!token) return
    const w = window.open('', '_blank', 'width=420,height=560')
    if (!w) return
    const img = document.querySelector('#my-attendance-qr-wrap img') as HTMLImageElement | null
    w.document.write(`<!doctype html><title>${name}</title><body style="font-family:system-ui;text-align:center;padding:24px">
      <img src="${img?.src ?? ''}" width="240" height="240" style="image-rendering:pixelated"/>
      <p style="font-size:18px;font-weight:600;margin:12px 0 2px">${name.replace(/</g, '&lt;')}</p>
      <p style="font-size:12px;color:#555;margin:0">Attendance card</p></body>`)
    w.document.close()
    w.focus()
    w.print()
  }

  return (
    <section className="rounded-2xl bg-white ring-1 ring-slate-900/[0.07] p-4 sm:p-5 flex items-center gap-4">
      <div className="flex-shrink-0 rounded-xl bg-white p-1.5 ring-1 ring-slate-900/[0.06]">
        {token ? (
          <span id="my-attendance-qr-wrap" className="block animate-fade-in"><QrImageWithId value={token} /></span>
        ) : (
          <span className="w-[132px] h-[132px] flex items-center justify-center text-slate-300"><QrCode size={36} /></span>
        )}
      </div>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold text-slate-900">My attendance QR</h3>
        <p className="mt-1 text-[12.5px] leading-snug text-slate-500">
          Show it to whoever scans attendance, or print it for your ID card. It holds a card number, not your details. Lost it? Ask the office for a new one; the old one stops working.
        </p>
        <GrowIn show={!!error}><p className="mt-1 text-[12px] text-amber-700">{error}</p></GrowIn>
        <button
          onClick={print}
          disabled={!token}
          className="mt-2.5 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12.5px] font-semibold bg-slate-900 text-white disabled:opacity-40"
        >
          <Printer size={13} /> Print
        </button>
      </div>
    </section>
  )
}

function QrImageWithId({ value }: { value: string }) {
  // The print window copies this image, so it needs a stable id.
  return <QrImage value={value} size={132} label="My attendance QR" className="block" />
}
