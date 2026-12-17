'use client'

// ─────────────────────────────────────────────────────────────────────────────
// One bill, and taking money against it.
//
// Opened from a row on the Bills tab and from a bill on a student's fee
// profile. Everything about the bill is here — what it charges, what has come
// in against it and how, what is still owed — and so is the counter
// (CounterPayment): the amount is filled in with what this bill still owes,
// and what is recorded is put against this bill, not spread across the
// family's others. Several bills at once are paid from the student's fee page.
//
// Cheques are cleared from here too. There is no separate cheque screen: a
// bill paid by cheque shows the cheque, and the cheque's next step is a button
// on it.
// ─────────────────────────────────────────────────────────────────────────────

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle, ArrowUpRight, Ban, Check, Download, FileText, Loader2, Printer, Receipt, RotateCcw, UserRound,
} from 'lucide-react'
import ModalShell from '@/components/ui/ModalShell'
import { useAcademicYear } from '@/contexts/AcademicYearContext'
import { useFeePermissions } from '@/hooks/useFeePermissions'
import { ADMIN, CHIP, FEE_ICON, fmtDate, inr } from '@/components/fees/ui'
import { Notice } from '@/components/fees/shell'
import { DocNo } from '@/components/fees/glass'
import { gradeLabel } from '@/lib/grades'
import { todayIn } from '@/lib/fees/engine/dates'
import { DEFAULT_FEE_SETTINGS, fetchFeeSettings, type PaymentRuleSettings } from '@/lib/fees/settings'
import {
  cancelInvoice, reversePayment, transitionInstrument,
  type CollectResult,
} from '@/lib/fees/invoices'
import {
  MODE_LABEL, billState, fetchBillDetail, modeOf,
  type BillDetail, type BillPayment, type PayState, type Timing,
} from '@/lib/fees/bills'
import { CounterPayment, TakenPanel } from '@/components/fees/CounterPayment'
import { buildInvoice, buildReceipt, printSpec } from '@/components/fees/statements/invoiceGenerate'
import { downloadStatement } from '@/components/fees/statements/generate'

// ── The chips every bill wears ─────────────────────────────────────────────

const PAY_TONE: Record<PayState, string> = {
  unpaid:    'bg-slate-100 text-slate-700',
  partial:   'bg-[#FBF1D6] text-[#7A5D12]',
  paid:      'bg-[#E6F2EA] text-[#1F6B42]',
  carried:   'bg-[#E9EEFA] text-[#3A5490]',
  cancelled: 'bg-zinc-200/80 text-zinc-600',
}
const PAY_TEXT: Record<PayState, string> = {
  unpaid: 'Unpaid', partial: 'Partly paid', paid: 'Paid', carried: 'Carried forward', cancelled: 'Cancelled',
}

export function BillChips({ pay, timing, className = '' }: { pay: PayState; timing: Timing; className?: string }) {
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      <span className={`${CHIP} ${PAY_TONE[pay]}`}>{PAY_TEXT[pay]}</span>
      {timing === 'overdue' && <span className={`${CHIP} bg-[#FBE7E7] text-[#A93232]`}>Overdue</span>}
      {timing === 'late' && <span className={`${CHIP} bg-[#FCEBDD] text-[#93501A]`}>Paid late</span>}
    </span>
  )
}

// ── The sheet ──────────────────────────────────────────────────────────────

export default function BillSheet({
  invoiceId, onClose, onChanged, showProfileLink = true,
}: {
  invoiceId: string
  onClose: () => void
  /** Told whenever money moved or the bill changed. */
  onChanged?: () => void
  /** Off when the sheet is opened from the profile it would link to. */
  showProfileLink?: boolean
}) {
  const { years } = useAcademicYear()
  const perms = useFeePermissions()
  const [detail, setDetail] = useState<BillDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [rules, setRules] = useState<PaymentRuleSettings>(DEFAULT_FEE_SETTINGS.payment_rules)
  const [taken, setTaken] = useState<CollectResult | null>(null)
  const [reversing, setReversing] = useState<BillPayment | null>(null)
  const [bouncing, setBouncing] = useState<BillPayment | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const showAmounts = !perms.amountsHidden
  const today = todayIn()

  const load = useCallback(async () => {
    setError(null)
    try {
      const d = await fetchBillDetail(invoiceId)
      setDetail(d)
      if (!d) setError('This bill could not be found.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this bill.')
    } finally {
      setLoading(false)
    }
  }, [invoiceId])

  useEffect(() => { void load() }, [load])

  const yearId = detail?.invoice.academic_year_id
  useEffect(() => {
    if (!yearId) return
    fetchFeeSettings(yearId).then(s => setRules(s.payment_rules)).catch(() => undefined)
  }, [yearId])

  const changed = useCallback(async () => {
    await load()
    onChanged?.()
  }, [load, onChanged])

  const yearCode = years.find(y => y.id === yearId)?.code ?? ''

  const state = useMemo(() => {
    if (!detail) return null
    const lastPaid = detail.payments.filter(p => p.status === 'verified')
      .map(p => p.paid_on).sort().at(-1) ?? null
    return billState(detail.invoice, detail.lines, lastPaid, today)
  }, [detail, today])

  const printReceipt = async (p: BillPayment, thermal: boolean) => {
    if (!detail || !p.receipt_no) return
    setBusy(`${thermal ? 'print' : 'pdf'}-${p.id}`)
    try {
      const spec = await buildReceipt({
        receipt_no: p.receipt_no, paid_on: p.paid_on, method: p.method, amount: p.amount ?? 0,
        reference: p.reference, status: p.status, against: p.against,
        verify_token: p.receipt_hash ?? p.id,
      }, detail.student, yearCode, thermal)
      if (thermal) await printSpec(spec); else await downloadStatement(spec)
    } finally {
      setBusy(null)
    }
  }

  const downloadBill = async () => {
    if (!detail) return
    const inv = detail.invoice
    setBusy('bill')
    try {
      const spec = await buildInvoice({
        number: inv.number, issue_date: inv.issue_date, due_date: inv.due_date,
        gross: inv.gross ?? 0, discount_total: inv.discount_total ?? 0,
        late_fee_total: inv.late_fee_total ?? 0, fine_total: inv.fine_total ?? 0,
        net: inv.net ?? 0, paid: inv.paid ?? 0, balance: inv.balance ?? 0,
        status: inv.status,
        lines: detail.lines.map(l => ({ label: l.label, amount: l.amount, kind: l.kind })),
        verify_token: inv.verify_token,
      }, detail.student, yearCode)
      await downloadStatement(spec)
    } finally {
      setBusy(null)
    }
  }

  const moveCheque = async (p: BillPayment, to: 'deposited' | 'cleared') => {
    if (!p.instrument) return
    setBusy(`chq-${p.id}`)
    setError(null)
    try {
      await transitionInstrument(p.instrument.id, to)
      await changed()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update that cheque.')
    } finally {
      setBusy(null)
    }
  }

  const inv = detail?.invoice
  const student = detail?.student
  const livePayments = detail?.payments.filter(p => p.status !== 'reversed' && p.status !== 'failed') ?? []
  const canCollect = perms.can('fees.collect') && !!state && (state.pay === 'unpaid' || state.pay === 'partial')
  const canCancel = perms.can('fees.invoice.cancel') && !!inv && !!state
    && state.pay !== 'cancelled' && state.pay !== 'carried' && livePayments.length === 0


  return (
    <>
      <ModalShell
        onClose={onClose}
        sharp
        size="xl"
        title="Fee bill"
        subtitle={inv ? `${inv.number}${student ? ` · ${student.full_name}` : ''}` : undefined}
        icon={<Receipt size={17} />}
        iconClassName={FEE_ICON}
        minHClass="sm:min-h-[30rem]"
        bodyClassName="!px-0 !py-0"
      >
        {loading ? (
          <div className="py-20 flex justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
        ) : !detail || !inv || !state ? (
          <div className="p-4"><Notice tone="error">{error ?? 'This bill could not be opened.'}</Notice></div>
        ) : (
          <div className="divide-y divide-[#EEEAE1]">
            {/* ── The bill, laid out the way a printed fee bill is ──────── */}
            <section className="px-4 sm:px-5 py-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Billed to</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                    <p className="text-[15px] font-bold text-slate-900 leading-snug break-words">{student?.full_name}</p>
                    {showProfileLink && student && (
                      <Link href={`/more/fees/students/${student.id}`} title="Open the full fee profile"
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-[#E2DDD2] bg-white text-[11.5px] font-semibold text-[#8B6F47] hover:text-[#5E4A2F] hover:border-[#CFC8B8]">
                        <UserRound size={12} /> Fee profile <ArrowUpRight size={12} />
                      </Link>
                    )}
                  </div>
                  <p className="text-[12.5px] text-slate-500 leading-snug">
                    {[student?.grade === null || student?.grade === undefined ? null : `${gradeLabel(student.grade)}${student.section ? ` ${student.section}` : ''}`,
                      student?.admission_no ? `Adm. ${student.admission_no}` : null, yearCode ? `Session ${yearCode}` : null].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[12.5px]">
                  <dt className="text-slate-500">Bill no.</dt>
                  <dd className="font-semibold text-slate-900 text-right tabular-nums"><DocNo value={inv.number} /></dd>
                  <dt className="text-slate-500">Bill date</dt>
                  <dd className="text-slate-900 text-right tabular-nums">{fmtDate(inv.issue_date)}</dd>
                  <dt className="text-slate-500">Due date</dt>
                  <dd className={`text-right tabular-nums ${state.timing === 'overdue' ? 'text-[#A93232] font-semibold' : 'text-slate-900'}`}>{fmtDate(inv.due_date)}</dd>
                  <dt className="text-slate-500">Status</dt>
                  <dd className="text-right"><BillChips pay={state.pay} timing={state.timing} className="justify-end" /></dd>
                </dl>
              </div>

              {inv.cancelled_reason && (
                <p className="text-[12.5px] text-[#962C2C] leading-snug">Cancelled: {inv.cancelled_reason}</p>
              )}

              <table className="w-full text-[13px] border-y border-[#E4DFD4]">
                <thead>
                  <tr className="bg-[#F7F5F0] text-[11.5px] text-slate-500">
                    <th className="w-8 py-1.5 pl-2 text-left font-medium">#</th>
                    <th className="py-1.5 text-left font-medium">Particulars</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2EEE6]">
                  {detail.lines.map((l, i) => (
                    <tr key={l.id} className={l.amount < 0 ? 'text-[#1F6B42]' : 'text-slate-800'}>
                      <td className="py-1.5 pl-2 align-top text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="py-1.5 pr-3 break-words">{l.label}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">
                        {l.amount < 0 && showAmounts ? '−' : ''}{inr(Math.abs(l.amount), showAmounts)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <dl className="ml-auto w-full sm:w-[260px] grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[13px]">
                {(inv.discount_total ?? 0) > 0 && (<>
                  <dt className="text-slate-500">Gross</dt>
                  <dd className="text-right tabular-nums">{inr(inv.gross, showAmounts)}</dd>
                  <dt className="text-slate-500">Concessions</dt>
                  <dd className="text-right tabular-nums text-[#1F6B42]">−{inr(inv.discount_total, showAmounts)}</dd>
                </>)}
                <dt className="font-semibold text-slate-900">Total</dt>
                <dd className={`text-right tabular-nums font-semibold ${state.pay === 'cancelled' ? 'line-through text-slate-400' : 'text-slate-900'}`}>{inr(inv.net, showAmounts)}</dd>
                <dt className="text-slate-500">Paid</dt>
                <dd className="text-right tabular-nums text-[#1F6B42]">{inr(inv.paid, showAmounts)}</dd>
                <dt className="pt-1.5 mt-0.5 border-t border-[#E4DFD4] font-bold text-slate-900">
                  {state.pay === 'carried' ? 'Carried forward' : 'Balance due'}
                </dt>
                <dd className={`pt-1.5 mt-0.5 border-t border-[#E4DFD4] text-right tabular-nums font-display text-[17px] font-bold ${
                  state.pay === 'cancelled' ? 'text-slate-400' : (inv.balance ?? 0) > 0 ? (state.timing === 'overdue' ? 'text-[#A93232]' : 'text-[#8A6A12]') : 'text-slate-900'}`}>
                  {state.pay === 'cancelled' ? '—' : inr(inv.balance, showAmounts)}
                </dd>
              </dl>
            </section>

            {error && <div className="px-4 sm:px-5 pt-3"><Notice tone="error">{error}</Notice></div>}

            {/* ── What came in ──────────────────────────────────────────── */}
            {detail.payments.length > 0 && (
              <section className="px-4 sm:px-5 py-3.5">
                <h3 className="text-[13px] font-semibold text-slate-900 mb-1">Payments</h3>
                <div className="divide-y divide-[#F2EEE6]">
                  {detail.payments.map(p => (
                    <PaymentLine
                      key={p.id} p={p} showAmounts={showAmounts} busy={busy}
                      canPrint={perms.can('fees.receipt.print')}
                      canReverse={perms.can('fees.payment.reverse')}
                      canCheque={perms.can('fees.instrument.manage')}
                      onPrint={thermal => void printReceipt(p, thermal)}
                      onReverse={() => setReversing(p)}
                      onCheque={to => to === 'bounced' ? setBouncing(p) : void moveCheque(p, to)}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* ── Taking money ──────────────────────────────────────────── */}
            {taken ? (
              <TakenPanel
                result={taken}
                showAmounts={showAmounts}
                onPrint={thermal => {
                  const p = detail.payments.find(x => x.id === taken.payment_id)
                  if (p) void printReceipt(p, thermal)
                }}
                onDone={() => setTaken(null)}
              />
            ) : canCollect ? (
              <CounterPayment
                key={`${inv.id}-${inv.balance}`}
                bills={[{ id: inv.id, number: inv.number, due_date: inv.due_date, seq: inv.seq ?? 0, balance: inv.balance }]}
                studentId={inv.student_id}
                studentName={student?.full_name ?? undefined}
                yearId={inv.academic_year_id}
                rules={rules}
                today={today}
                canBackdate={perms.can('fees.collect.backdate')}
                showAmounts={showAmounts}
                onTaken={async result => { setTaken(result); await changed() }}
              />
            ) : null}

            {/* ── The bill itself ───────────────────────────────────────── */}
            <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center gap-2">
              <button onClick={() => void downloadBill()} disabled={busy === 'bill'} className={ADMIN.ghostBtn}>
                {busy === 'bill' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download bill
              </button>
              {canCancel && (
                <button onClick={() => setCancelling(true)}
                        className={`${ADMIN.ghostBtn} sm:ml-auto hover:!text-[#A93232] hover:!border-[#EFC8C8]`}>
                  <Ban size={14} /> Cancel bill
                </button>
              )}
            </div>
          </div>
        )}
      </ModalShell>

      {reversing && (
        <ReasonDialog
          title="Reverse this payment"
          warning={`${reversing.receipt_no ?? 'This receipt'} for ${inr(reversing.amount, showAmounts)} will be marked reversed. The bills it paid reopen, and the receipt's QR will say it was cancelled. Nothing is deleted.`}
          question="Why is it being reversed?"
          placeholder="Cash did not tally at the end of the day"
          action="Reverse payment"
          icon={<RotateCcw size={14} />}
          onClose={() => setReversing(null)}
          onSubmit={async reason => { await reversePayment(reversing.id, reason); setReversing(null); await changed() }}
        />
      )}

      {cancelling && inv && (
        <ReasonDialog
          title={`Cancel ${inv.number}`}
          warning={`This bill for ${inr(inv.net, showAmounts)} stops counting towards what the family owes. It is kept, not deleted, and its QR will say it was cancelled.`}
          question="Why?"
          placeholder="Issued in error — the student had already left"
          action="Cancel the bill"
          icon={<Ban size={14} />}
          onClose={() => setCancelling(false)}
          onSubmit={async reason => { await cancelInvoice(inv.id, reason); setCancelling(false); await changed() }}
        />
      )}

      {bouncing?.instrument && (
        <BounceDialog
          payment={bouncing}
          showAmounts={showAmounts}
          onClose={() => setBouncing(null)}
          onSubmit={async (note, charge) => {
            await transitionInstrument(bouncing.instrument!.id, 'bounced', note, charge)
            setBouncing(null)
            await changed()
          }}
        />
      )}
    </>
  )
}

// ── A payment against the bill ────────────────────────────────────────────

const INSTRUMENT_TEXT: Record<string, string> = {
  received: 'Cheque in hand', deposited: 'At the bank', cleared: 'Cleared', bounced: 'Bounced', cancelled: 'Cancelled',
}

function PaymentLine({
  p, showAmounts, busy, canPrint, canReverse, canCheque, onPrint, onReverse, onCheque,
}: {
  p: BillPayment
  showAmounts: boolean
  busy: string | null
  canPrint: boolean
  canReverse: boolean
  canCheque: boolean
  onPrint: (thermal: boolean) => void
  onReverse: () => void
  onCheque: (to: 'deposited' | 'cleared' | 'bounced') => void
}) {
  const reversed = p.status === 'reversed'
  const ins = p.instrument
  const split = p.amount !== null && Math.abs((p.amount ?? 0) - p.allocated) > 0.009
  const chequeOpen = ins && (ins.status === 'received' || ins.status === 'deposited')
  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-[180px]">
          <p className="text-[13px] font-semibold text-slate-900 break-words">
            {p.receipt_no ? <DocNo value={p.receipt_no} /> : 'Receipt pending'}
          </p>
          <p className="text-[12px] text-slate-500 leading-snug break-words">
            {fmtDate(p.paid_on)} · {MODE_LABEL[modeOf(p.method)]}
            {ins ? ` ${ins.number}${ins.bank ? `, ${ins.bank}` : ''}` : ''}
            {p.reference ? ` · ${p.reference}` : ''}
          </p>
          <span className="mt-1 inline-flex flex-wrap gap-1">
            {reversed && <span className={`${CHIP} bg-[#FBE7E7] text-[#A93232]`}>Reversed</span>}
            {ins && <span className={`${CHIP} ${ins.status === 'cleared' ? 'bg-[#E6F2EA] text-[#1F6B42]'
              : ins.status === 'bounced' ? 'bg-[#FBE7E7] text-[#A93232]' : 'bg-[#FBF1D6] text-[#7A5D12]'}`}>
              {INSTRUMENT_TEXT[ins.status] ?? ins.status}
              {ins.is_postdated && ins.present_on && ins.status === 'received' ? ` · present ${fmtDate(ins.present_on)}` : ''}
            </span>}
          </span>
          {p.reversal_reason && <p className="text-[12px] text-[#962C2C] mt-1">Reversed: {p.reversal_reason}</p>}
        </div>
        <div className="text-right">
          <p className={`text-[14px] font-bold tabular-nums ${reversed ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
            {inr(p.allocated, showAmounts)}
          </p>
          {split && showAmounts && (
            <p className="text-[11.5px] text-slate-500">of {inr(p.amount, true)} received</p>
          )}
        </div>
      </div>

      {(canPrint || (canReverse && p.status === 'verified') || (canCheque && chequeOpen)) && !reversed && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {canPrint && p.receipt_no && (
            <>
              <button onClick={() => onPrint(true)} disabled={busy === `print-${p.id}`} className={`${ADMIN.ghostBtn} !h-7 !px-2.5 !text-[12px]`}>
                {busy === `print-${p.id}` ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Print
              </button>
              <button onClick={() => onPrint(false)} disabled={busy === `pdf-${p.id}`} className={`${ADMIN.ghostBtn} !h-7 !px-2.5 !text-[12px]`}>
                {busy === `pdf-${p.id}` ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} A4 receipt
              </button>
            </>
          )}
          {canCheque && chequeOpen && (
            busy === `chq-${p.id}` ? <Loader2 size={14} className="animate-spin text-slate-400 mx-2" /> : (
              <>
                {ins!.status === 'received' && (
                  <button onClick={() => onCheque('deposited')} className={`${ADMIN.ghostBtn} !h-7 !px-2.5 !text-[12px]`}>Deposited</button>
                )}
                <button onClick={() => onCheque('cleared')} className={`${ADMIN.darkBtn} !h-7 !px-2.5 !text-[12px]`}>
                  <Check size={13} /> Cleared
                </button>
                <button onClick={() => onCheque('bounced')}
                        className={`${ADMIN.ghostBtn} !h-7 !px-2.5 !text-[12px] hover:!text-[#A93232]`}>Bounced</button>
              </>
            )
          )}
          {canReverse && p.status === 'verified' && (
            <button onClick={onReverse}
                    className={`${ADMIN.ghostBtn} !h-7 !px-2.5 !text-[12px] sm:ml-auto hover:!text-[#A93232] hover:!border-[#EFC8C8]`}>
              <RotateCcw size={13} /> Reverse
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ── Confirmations ─────────────────────────────────────────────────────────

function ReasonDialog({
  title, warning, question, placeholder, action, icon, onClose, onSubmit,
}: {
  title: string
  warning: string
  question: string
  placeholder: string
  action: string
  icon: React.ReactNode
  onClose: () => void
  onSubmit: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const go = async () => {
    setBusy(true); setError(null)
    try { await onSubmit(reason.trim()) }
    catch (e) { setError(e instanceof Error ? e.message : 'That did not work.') }
    finally { setBusy(false) }
  }

  return (
    <ModalShell onClose={onClose} sharp size="md" title={title} icon={icon} iconClassName={FEE_ICON} zClass="z-[60]">
      <div className="space-y-3.5">
        <Notice tone="warn">{warning}</Notice>
        <label className="block">
          <span className="block text-[12px] font-medium text-slate-500 mb-1">{question}</span>
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} autoFocus
                    placeholder={placeholder} className={`${ADMIN.inputPlain} resize-none`} />
          <span className="block text-[12px] text-slate-500 mt-1">Kept on the record with your name and the time.</span>
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className={ADMIN.ghostBtn}>Keep it</button>
          <button onClick={() => void go()} disabled={busy || reason.trim().length < 3} className={ADMIN.darkBtn}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : icon} {action}
          </button>
        </div>
      </div>
    </ModalShell>
  )
}

function BounceDialog({ payment, showAmounts, onClose, onSubmit }: {
  payment: BillPayment
  showAmounts: boolean
  onClose: () => void
  onSubmit: (note: string, charge: number) => Promise<void>
}) {
  const [note, setNote] = useState('')
  const [charge, setCharge] = useState('0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const go = async () => {
    setBusy(true); setError(null)
    try { await onSubmit(note.trim(), Number(charge) || 0) }
    catch (e) { setError(e instanceof Error ? e.message : 'That did not work.') }
    finally { setBusy(false) }
  }

  return (
    <ModalShell onClose={onClose} sharp size="md" title="Cheque bounced" icon={<AlertTriangle size={16} />}
                iconClassName={FEE_ICON} zClass="z-[60]">
      <div className="space-y-3.5">
        <Notice tone="warn">
          {payment.instrument?.number ? `Cheque ${payment.instrument.number}` : 'The cheque'} for {inr(payment.amount, showAmounts)} is
          marked bounced and the bill reopens. A bank charge entered here is added to the family&rsquo;s account.
        </Notice>
        <label className="block">
          <span className="block text-[12px] font-medium text-slate-500 mb-1">Bank charge to pass on (₹)</span>
          <input type="number" min={0} value={charge} onChange={e => setCharge(e.target.value)}
                 className={`${ADMIN.inputPlain} sm:max-w-[200px]`} />
        </label>
        <label className="block">
          <span className="block text-[12px] font-medium text-slate-500 mb-1">What the bank said</span>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Insufficient funds"
                 className={ADMIN.inputPlain} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className={ADMIN.ghostBtn}>Back</button>
          <button onClick={() => void go()} disabled={busy} className={ADMIN.darkBtn}>
            {busy && <Loader2 size={14} className="animate-spin" />} Mark bounced
          </button>
        </div>
      </div>
    </ModalShell>
  )
}
