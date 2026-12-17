'use client'

// ─────────────────────────────────────────────────────────────────────────────
// Taking money at the counter, against one bill or several.
//
// Opened from a bill (BillSheet: that bill alone) and from a student's fee
// page with several bills ticked (one payment, one receipt). The amount starts
// at what the ticked bills owe together. With more than one bill the clerk
// chooses how it is split: oldest due first, or each bill's share by hand. The
// school's part-payment rules apply to the whole payment (planSpread). A
// cheque or DD is entered once, whatever it covers. For UPI the counter can
// show a QR for the amount, to the school's own UPI ID, and the clerk records
// the transaction ID once the parent has paid.
//
// Ported from EdZee (P6). fee_collect checks the bills the browser names:
// each the student's own, in this session, live, named once, and never paid
// more than it owes (supabase-migrations/fee_collect_bills_checked.sql).
// ─────────────────────────────────────────────────────────────────────────────

import React, { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, FileText, Loader2, Printer, QrCode, Receipt } from 'lucide-react'
import QRCode from 'qrcode'
import { ADMIN, fmtDate, inr } from '@/components/fees/ui'
import { Segmented } from '@/components/fees/shell'
import { formatPaise, toPaise, toRupees } from '@/lib/fees/engine/money'
import { planSpread, type SpreadMode } from '@/lib/fees/engine/allocate'
import type { PaymentRuleSettings } from '@/lib/fees/settings'
import { collectPayment, type CollectResult, type PaymentMethod } from '@/lib/fees/invoices'
import { buildUpiLink, fetchUpiConfig, type UpiConfig } from '@/lib/bus'

export type ModeKey = 'cash' | 'upi' | 'cheque' | 'bank_transfer' | 'other'

export const MODE_OPTIONS: { key: ModeKey; label: string }[] = [
  { key: 'cash', label: 'Cash' },
  { key: 'upi', label: 'UPI' },
  { key: 'cheque', label: 'Cheque' },
  { key: 'bank_transfer', label: 'Bank transfer' },
  { key: 'other', label: 'Other' },
]

export interface CounterBill {
  id: string
  number: string
  due_date: string
  seq: number
  /** null when amounts are hidden from this account. */
  balance: number | null
}

export function CounterPayment({
  bills, studentId, studentName, yearId, rules, today, canBackdate, showAmounts, onTaken,
}: {
  bills: CounterBill[]
  studentId: string
  studentName?: string
  yearId: string
  rules: PaymentRuleSettings
  today: string
  canBackdate: boolean
  showAmounts: boolean
  onTaken: (r: CollectResult) => void | Promise<void>
}) {
  const several = bills.length > 1
  const hidden = bills.some(b => b.balance === null)
  const owedTotal = hidden ? null : bills.reduce((s, b) => s + (b.balance ?? 0), 0)

  const [amount, setAmount] = useState(owedTotal !== null && showAmounts ? String(owedTotal) : '')
  const [spread, setSpread] = useState<SpreadMode>('oldest_first')
  const [shares, setShares] = useState<Record<string, string>>(
    () => Object.fromEntries(bills.map(b => [b.id, b.balance === null ? '' : String(b.balance)])))
  const [mode, setMode] = useState<ModeKey>('cash')
  const [instrumentKind, setInstrumentKind] = useState<'cheque' | 'dd'>('cheque')
  const [other, setOther] = useState<'card' | 'wallet'>('card')
  const [paidOn, setPaidOn] = useState(today)
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [cheque, setCheque] = useState({ number: '', bank: '', instrument_date: today, is_postdated: false, present_on: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const method: PaymentMethod = mode === 'cheque' ? instrumentKind : mode === 'other' ? other : mode
  const entered = toPaise(Number(amount) || 0)

  const payable = useMemo(() => bills.map(b => ({
    id: b.id, number: b.number, dueDate: b.due_date, seq: b.seq, balance: toPaise(b.balance ?? 0),
  })), [bills])

  const byHand = useMemo(
    () => Object.fromEntries(Object.entries(shares).map(([id, v]) => [id, toPaise(Number(v) || 0)])), [shares])

  // By hand, the amount follows the shares as they are typed.
  useEffect(() => {
    if (spread !== 'by_hand') return
    const sum = Object.values(byHand).reduce((s, p) => s + p, 0)
    setAmount(String(toRupees(sum)))
  }, [spread, byHand])

  const plan = useMemo(() => planSpread(entered, payable, {
    partialAllowed: rules.partial_allowed,
    minPartialAmount: toPaise(rules.min_partial_amount),
    allowOverpayment: rules.allow_overpayment,
    allowBackdatedDays: rules.allow_backdated_days,
  }, spread, byHand, { paidOn, today, canBackdate }), [entered, payable, rules, spread, byHand, paidOn, today, canBackdate])

  const needsInstrument = mode === 'cheque'
  const ready = (hidden || plan.check.ok) && entered > 0 && (!needsInstrument || cheque.number.trim().length > 0)

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const rupees = toRupees(entered)
      const result = await collectPayment({
        student_id: studentId,
        academic_year_id: yearId,
        amount: rupees,
        method,
        // Against the ticked bills, never more than each owes. Anything over
        // becomes a credit (the database does that). Without visible balances
        // the database splits it the usual way over the ticked bills.
        allocations: hidden
          ? bills.map(b => ({ invoice_id: b.id, amount: rupees }))
          : plan.allocations.map(a => ({ invoice_id: a.invoiceId, amount: toRupees(a.amount) })),
        paid_on: paidOn === today ? undefined : paidOn,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        instrument: needsInstrument ? {
          kind: instrumentKind,
          number: cheque.number.trim(),
          bank: cheque.bank.trim() || undefined,
          instrument_date: cheque.instrument_date || undefined,
          is_postdated: cheque.is_postdated,
          present_on: cheque.is_postdated ? (cheque.present_on || undefined) : undefined,
        } : null,
      })
      await onTaken(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That payment was not recorded.')
    } finally {
      setBusy(false)
    }
  }

  const field = 'block'
  const label = 'block text-[12px] font-medium text-slate-500 mb-1'

  return (
    <section className="px-4 sm:px-5 py-4 bg-[#FBFAF6]">
      <h3 className="text-[13px] font-semibold text-slate-900">
        {several ? `One payment for ${bills.length} bills` : 'Record a payment'}
      </h3>
      <p className="text-[12px] text-slate-500 mb-3">
        {several
          ? 'One receipt lists every bill it pays. The receipt is numbered the moment it is saved.'
          : 'Put against this bill. The receipt is numbered the moment it is saved.'}
      </p>

      {several && showAmounts && !hidden && (
        <div className="mb-3">
          <Segmented<SpreadMode> size="sm" value={spread} onChange={setSpread}
            options={[{ key: 'oldest_first', label: 'Oldest due first' }, { key: 'by_hand', label: 'By hand' }]} />
          <ul className="mt-2 divide-y divide-[#EEEAE1] rounded-xl border border-[#E7E2D7] bg-white">
            {orderedForShow(bills).map(b => {
              const a = plan.allocations.find(x => x.invoiceId === b.id)
              return (
                <li key={b.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-slate-900 tabular-nums break-words">{b.number}</span>
                    <span className="block text-[11.5px] text-slate-500">due {fmtDate(b.due_date)} · owes {inr(b.balance, true)}</span>
                  </span>
                  {spread === 'by_hand' ? (
                    <input type="number" inputMode="decimal" min={0} aria-label={`Share for ${b.number}`}
                           value={shares[b.id] ?? ''} onChange={e => setShares(s => ({ ...s, [b.id]: e.target.value }))}
                           className={`${ADMIN.inputPlain} !w-28 text-right tabular-nums`} />
                  ) : (
                    <span className="text-[13px] font-semibold tabular-nums text-slate-900">
                      {a ? formatPaise(a.amount) : '—'}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={field}>
          <span className={label}>Amount (₹){several && owedTotal !== null && showAmounts ? ` · the bills owe ${inr(owedTotal, true)}` : ''}</span>
          <input type="number" inputMode="decimal" min={0} value={amount} readOnly={spread === 'by_hand' && several}
                 onChange={e => setAmount(e.target.value)}
                 className={`${ADMIN.inputPlain} !text-[16px] font-semibold tabular-nums`} />
        </label>
        <label className={field}>
          <span className={label}>Received on</span>
          <input type="date" value={paidOn} max={today} disabled={!canBackdate}
                 onChange={e => setPaidOn(e.target.value)} className={ADMIN.inputPlain} />
        </label>
        <div className="sm:col-span-2">
          <span className={label}>Paid by</span>
          {/* A grid of capsules rather than one switch, so five choices still
              read in full on the narrowest phone. */}
          <div role="radiogroup" aria-label="Paid by" className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
            {MODE_OPTIONS.map(o => {
              const on = o.key === mode
              return (
                <button key={o.key} type="button" role="radio" aria-checked={on} onClick={() => setMode(o.key)}
                        className={`h-9 rounded-full px-2 text-[12.5px] font-semibold whitespace-nowrap transition active:scale-[0.97] ${
                          on ? 'text-white bg-gradient-to-b from-[#3D3B40] to-[#27272A] shadow-[inset_0_1px_0_rgba(255,255,255,.16)]'
                             : 'bg-white border border-[#E2DDD2] text-slate-700 hover:border-[#CFC8B8]'}`}>
                  {o.key === 'bank_transfer'
                    ? <><span className="min-[400px]:hidden">Bank</span><span className="max-[399px]:hidden">{o.label}</span></>
                    : o.label}
                </button>
              )
            })}
          </div>
        </div>

        {mode === 'upi' && entered > 0 && (
          <CounterUpiQr amount={toRupees(entered)} note={`${studentName ?? 'Fees'} ${bills.map(b => b.number).join(' ')}`.slice(0, 50)} />
        )}

        {mode === 'cheque' && (
          <>
            <div className="sm:col-span-2">
              <Segmented<'cheque' | 'dd'> size="sm" value={instrumentKind} onChange={setInstrumentKind}
                options={[{ key: 'cheque', label: 'Cheque' }, { key: 'dd', label: 'Demand draft' }]} />
              {several && <p className="text-[12px] text-slate-500 mt-1">One {instrumentKind === 'dd' ? 'draft' : 'cheque'} for all {bills.length} bills.</p>}
            </div>
            <label className={field}>
              <span className={label}>{instrumentKind === 'dd' ? 'Draft number' : 'Cheque number'}</span>
              <input value={cheque.number} onChange={e => setCheque({ ...cheque, number: e.target.value })}
                     className={ADMIN.inputPlain} inputMode="numeric" />
            </label>
            <label className={field}>
              <span className={label}>Bank</span>
              <input value={cheque.bank} onChange={e => setCheque({ ...cheque, bank: e.target.value })}
                     className={ADMIN.inputPlain} />
            </label>
            <label className={field}>
              <span className={label}>Dated</span>
              <input type="date" value={cheque.instrument_date}
                     onChange={e => setCheque({ ...cheque, instrument_date: e.target.value })} className={ADMIN.inputPlain} />
            </label>
            <label className={`${field} flex items-end`}>
              <span className="flex items-center gap-2.5 h-9">
                <input type="checkbox" checked={cheque.is_postdated}
                       onChange={e => setCheque({ ...cheque, is_postdated: e.target.checked })}
                       className="w-4 h-4 accent-[#27272A]" />
                <span className="text-[13px] text-slate-700">Post-dated — present it later</span>
              </span>
            </label>
            {cheque.is_postdated && (
              <label className={`${field} sm:col-span-2`}>
                <span className={label}>Present on</span>
                <input type="date" value={cheque.present_on}
                       onChange={e => setCheque({ ...cheque, present_on: e.target.value })}
                       className={`${ADMIN.inputPlain} sm:max-w-[220px]`} />
                <span className="block text-[12px] text-[#7A5D12] mt-1">
                  {several ? 'The bills stay unpaid' : 'The bill stays unpaid'} until the cheque clears. The receipt says so if anyone scans it.
                </span>
              </label>
            )}
          </>
        )}

        {mode === 'other' && (
          <label className={field}>
            <span className={label}>Method</span>
            <select value={other} onChange={e => setOther(e.target.value as 'card' | 'wallet')} className={ADMIN.inputPlain}>
              <option value="card">Card</option>
              <option value="wallet">Wallet</option>
            </select>
          </label>
        )}

        {mode !== 'cash' && (
          <label className={`${field} ${mode === 'other' ? '' : 'sm:col-span-2'}`}>
            <span className={label}>Reference</span>
            <input value={reference} onChange={e => setReference(e.target.value)}
                   placeholder={mode === 'upi' ? 'UPI transaction ID' : mode === 'bank_transfer' ? 'UTR number' : 'Slip or transaction ID'}
                   className={ADMIN.inputPlain} />
          </label>
        )}

        <label className={`${field} sm:col-span-2`}>
          <span className={label}>Note</span>
          <input value={notes} onChange={e => setNotes(e.target.value)} className={ADMIN.inputPlain} />
        </label>
      </div>

      {!canBackdate && (
        <p className="text-[12px] text-slate-500 mt-2">Changing the date needs the backdating permission.</p>
      )}
      {!hidden && !plan.check.ok && entered > 0 && (
        <p className="mt-3 text-[12.5px] text-[#962C2C] flex items-start gap-1.5">
          <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" /> {plan.check.reason}
        </p>
      )}
      {!hidden && plan.check.ok && plan.credited > 0 && (
        <p className="mt-3 text-[12.5px] text-[#7A5D12]">
          {formatPaise(plan.credited)} more than {several ? 'these bills owe' : 'this bill owes'} — kept as a credit for the student&rsquo;s next bill.
        </p>
      )}
      {error && <p className="mt-3 text-[12.5px] text-[#962C2C]">{error}</p>}

      <button onClick={() => void submit()} disabled={busy || !ready} className={`${ADMIN.goldBtn} mt-4 w-full sm:w-auto !h-10 !px-5 !text-[13.5px]`}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Receipt size={15} />}
        {busy ? 'Recording' : `Record ${entered > 0 && showAmounts ? formatPaise(entered) : 'payment'}`}
      </button>
    </section>
  )
}

function orderedForShow(bills: CounterBill[]): CounterBill[] {
  return [...bills].sort((a, b) => a.due_date.localeCompare(b.due_date) || a.seq - b.seq)
}

/** A QR for the parent to pay the counter's amount to the school's own UPI ID. */
function CounterUpiQr({ amount, note }: { amount: number; note: string }) {
  const [upi, setUpi] = useState<UpiConfig | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => { if (open && !upi) fetchUpiConfig().then(setUpi).catch(() => setUpi({ vpa: '', payee_name: '' })) }, [open, upi])
  useEffect(() => {
    if (!open || !upi?.vpa) return
    let live = true
    const link = buildUpiLink({ vpa: upi.vpa, payeeName: upi.payee_name || 'School fees', amount, note })
    QRCode.toDataURL(link, { width: 220, margin: 1 }).then(u => { if (live) setQr(u) }).catch(() => undefined)
    return () => { live = false }
  }, [open, upi, amount, note])

  return (
    <div className="sm:col-span-2">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={ADMIN.ghostBtn}>
          <QrCode size={14} /> Show a UPI QR for {inr(amount, true)}
        </button>
      ) : !upi ? (
        <Loader2 size={16} className="animate-spin text-slate-400" />
      ) : !upi.vpa ? (
        <p className="text-[12.5px] text-[#7A5D12]">The school&rsquo;s UPI ID isn&rsquo;t set yet (Fees, Fee settings, Collection).</p>
      ) : (
        <div className="flex items-center gap-4 rounded-xl border border-[#E7E2D7] bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, nothing to optimise */}
          {qr ? <img src={qr} alt={`UPI QR for ${inr(amount, true)}`} width={140} height={140} className="rounded-lg" />
              : <Loader2 size={16} className="animate-spin text-slate-400" />}
          <span className="text-[12.5px] text-slate-600">
            The parent scans this to pay <b className="text-slate-900">{inr(amount, true)}</b> to {upi.vpa}.
            When it shows paid on their phone, type the UPI transaction ID below and record it.
          </span>
        </div>
      )}
    </div>
  )
}

export function TakenPanel({ result, showAmounts, onPrint, onDone }: {
  result: CollectResult
  showAmounts: boolean
  onPrint: (thermal: boolean) => void
  onDone: () => void
}) {
  return (
    <section className="px-4 sm:px-5 py-5 bg-[#F1F8F3] text-center">
      <div className="w-11 h-11 mx-auto rounded-full bg-white border border-[#C6E3D2] flex items-center justify-center">
        <Check size={20} className="text-[#1F6B42]" />
      </div>
      <p className="mt-2 text-[13px] text-slate-600">Payment recorded</p>
      <p className="text-[17px] font-bold text-slate-900 break-words">{result.receipt_no}</p>
      {result.status === 'pending' && (
        <p className="text-[12.5px] text-[#7A5D12] mt-1.5 max-w-sm mx-auto">
          Held against an uncleared cheque. The bill stays open until it clears.
        </p>
      )}
      {showAmounts && result.credited > 0 && (
        <p className="text-[12.5px] text-slate-600 mt-1.5">{inr(result.credited)} kept as a credit for the next bill.</p>
      )}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <button onClick={() => onPrint(true)} className={ADMIN.darkBtn}><Printer size={14} /> Print receipt</button>
        <button onClick={() => onPrint(false)} className={ADMIN.ghostBtn}><FileText size={14} /> A4 receipt</button>
        <button onClick={onDone} className={ADMIN.ghostBtn}>Done</button>
      </div>
    </section>
  )
}
