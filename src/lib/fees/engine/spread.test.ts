// One payment over the bills ticked at the counter (P6): planSpread.
import { describe, expect, it } from 'vitest'
import { planSpread, type PaymentRules } from './allocate'

const bill = (id: string, dueDate: string, rupees: number, seq = 1) => ({ id, number: id.toUpperCase(), dueDate, seq, balance: rupees * 100 })
const BILLS = [bill('t2', '2026-10-01', 5000), bill('t1', '2026-07-01', 3000), bill('bus', '2026-07-01', 1200, 2)]
const OPEN: PaymentRules = { partialAllowed: true, minPartialAmount: 0, allowOverpayment: true, allowBackdatedDays: 30 }
const rs = (n: number) => n * 100

describe('oldest due first', () => {
  it('exact: every ticked bill cleared, nothing over', () => {
    const p = planSpread(rs(9200), BILLS, OPEN)
    expect(p.owed).toBe(rs(9200))
    expect(p.allocations.map(a => [a.invoiceId, a.amount, a.remaining])).toEqual([
      ['t1', rs(3000), 0], ['bus', rs(1200), 0], ['t2', rs(5000), 0]])
    expect(p.credited).toBe(0)
    expect(p.check.ok).toBe(true)
  })
  it('short: the oldest are cleared first, the newest is left owing', () => {
    const p = planSpread(rs(5000), BILLS, OPEN)
    expect(p.allocations.map(a => [a.invoiceId, a.amount])).toEqual([['t1', rs(3000)], ['bus', rs(1200)], ['t2', rs(800)]])
    expect(p.allocations.at(-1)!.remaining).toBe(rs(4200))
  })
  it('over: the bills are cleared and the rest is credit', () => {
    const p = planSpread(rs(10000), BILLS, OPEN)
    expect(p.allocated).toBe(rs(9200))
    expect(p.credited).toBe(rs(800))
    expect(p.check.ok).toBe(true)
  })
  it('follows the school: no part payment, a minimum, no overpayment', () => {
    expect(planSpread(rs(5000), BILLS, { ...OPEN, partialAllowed: false }).check.ok).toBe(false)
    expect(planSpread(rs(500), BILLS, { ...OPEN, minPartialAmount: rs(1000) }).check.ok).toBe(false)
    expect(planSpread(rs(1500), BILLS, { ...OPEN, minPartialAmount: rs(1000) }).check.ok).toBe(true)
    expect(planSpread(rs(10000), BILLS, { ...OPEN, allowOverpayment: false }).check.ok).toBe(false)
  })
})

describe('by hand', () => {
  it('puts each share on its bill', () => {
    const p = planSpread(rs(4000), BILLS, OPEN, 'by_hand', { t2: rs(4000) })
    expect(p.allocations.map(a => [a.invoiceId, a.amount, a.remaining])).toEqual([['t2', rs(4000), rs(1000)]])
    expect(p.check.ok).toBe(true)
  })
  it('refuses a share above what the bill owes, or nothing at all', () => {
    expect(planSpread(rs(4000), BILLS, OPEN, 'by_hand', { t1: rs(4000) }).check).toMatchObject({ ok: false })
    expect(planSpread(rs(0), BILLS, OPEN, 'by_hand', {}).check).toMatchObject({ ok: false })
  })
  it('with part payment off, each bill paid must be paid in full; a ticked bill left out is fine', () => {
    const off = { ...OPEN, partialAllowed: false }
    expect(planSpread(rs(2000), BILLS, off, 'by_hand', { t1: rs(2000) }).check.ok).toBe(false)
    expect(planSpread(rs(3000), BILLS, off, 'by_hand', { t1: rs(3000) }).check.ok).toBe(true)
  })
})
