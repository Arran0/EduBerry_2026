import { describe, it, expect } from 'vitest'
import { trayCards, placeCard, unplaceEntry, unplacedFor } from './manual'
import type { TrayCard } from './manual'
import { buildSolverPayload } from './solverPayload'
import { generateTimetable } from './generator'
import { mergeTimetableStaff } from './staff'
import type { SupportStaff } from '../supportStaff'
import type { UserProfile } from '../supabase'
import type {
  CombinedClassInput, PeriodSlot, PlacedEntry, Requirement, TimetableConfig, TimetableConstraint, Weekday,
} from './types'

const DAYS: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
const config: TimetableConfig = {
  id: 'cfg', name: 'Main', academic_year: null, working_days: DAYS,
  is_active: true, created_by: null, created_at: '', updated_at: '',
}

/** Six periods with a break after the third. */
const SLOTS: PeriodSlot[] = [0, 1, 2, 'brk', 3, 4, 5].map((i, k) => ({
  id: i === 'brk' ? 'brk' : `s${i}`, config_id: 'cfg', group_id: null, position: k + 1,
  label: null, start_time: null, end_time: null, is_break: i === 'brk', created_at: '', updated_at: '',
}))
const WEEK = SLOTS.filter((s) => !s.is_break)

const req = (over: Partial<Requirement> & Pick<Requirement, 'id' | 'homeroom_id' | 'subject_id'>): Requirement => ({
  config_id: 'cfg', teacher_id: null, teacher_ids: [], periods_per_week: 1,
  room_type: 'classroom', max_per_day: 1, min_block: 1, max_block: 1, group_id: null,
  created_at: '', updated_at: '', ...over,
})

const SUPPORT = 'support-ravi' // a PT coach kept as support staff
const english = req({ id: 'eng4a', homeroom_id: '4A', subject_id: 'english', teacher_id: 'priya', teacher_ids: ['priya'], periods_per_week: 5 })
const scienceDouble = req({ id: 'sci4a', homeroom_id: '4A', subject_id: 'science', teacher_ids: ['kumar'], periods_per_week: 4, min_block: 2, max_block: 2, max_per_day: 2 })
const pt = req({ id: 'pt4b', homeroom_id: '4B', subject_id: 'pt', teacher_id: SUPPORT, teacher_ids: [SUPPORT], periods_per_week: 2 })

const ctx = (entries: PlacedEntry[]) => ({ entries, weekSlots: () => WEEK, newKey: () => 'k1' })
const card = (cards: TrayCard[], sourceId: string) => cards.find((c) => c.sourceId === sourceId)!

function place(entries: PlacedEntry[], c: TrayCard, hr: string, day: Weekday, slot: string): PlacedEntry[] {
  const r = placeCard(c, hr, day, slot, ctx(entries))
  if (!r.ok) throw new Error(r.reason)
  return r.entries
}

describe('the tray of unplaced periods', () => {
  it('stacks what a requirement asks per week minus what is placed', () => {
    const cards = trayCards([english, scienceDouble], [], [])
    expect(card(cards, 'eng4a')).toMatchObject({ count: 5, size: 1, subjectId: 'english', members: [{ homeroomId: '4A', groupId: null }] })
    // A double is a two-slot card: four periods a week is two of them.
    expect(card(cards, 'sci4a')).toMatchObject({ count: 2, size: 2 })
    expect(unplacedFor('sci4a', cards)).toBe(4)
  })

  it('leaves four after one is placed, and none once all five are', () => {
    let entries = place([], card(trayCards([english], [], []), 'eng4a'), '4A', 'monday', 's0')
    expect(card(trayCards([english], [], entries), 'eng4a').count).toBe(4)
    for (const d of ['tuesday', 'wednesday', 'thursday', 'friday'] as Weekday[]) {
      entries = place(entries, card(trayCards([english], [], entries), 'eng4a'), '4A', d, 's0')
    }
    expect(trayCards([english], [], entries)).toEqual([])
  })
})

describe('placing a card by hand', () => {
  it('pins it, so the generator builds around it and "Clear unpinned" spares it', () => {
    const entries = place([], card(trayCards([english], [], []), 'eng4a'), '4A', 'monday', 's2')
    expect(entries).toEqual([expect.objectContaining({
      homeroomId: '4A', day: 'monday', slotId: 's2', subjectId: 'english', teacherIds: ['priya'], isLocked: true, blockKey: null,
    })])
    expect(entries.filter((e) => e.isLocked)).toHaveLength(1) // what Clear unpinned keeps
    const run = generateTimetable({ config, slots: SLOTS, requirements: [english], unavailability: [], rooms: [], locked: entries, seed: 1 })
    expect(run.entries).toContainEqual(expect.objectContaining({ day: 'monday', slotId: 's2', subjectId: 'english', isLocked: true }))
    expect(run.entries.filter((e) => e.subjectId === 'english')).toHaveLength(5)
  })

  it('puts a double into two periods that share one block key', () => {
    const entries = place([], card(trayCards([scienceDouble], [], []), 'sci4a'), '4A', 'tuesday', 's3')
    expect(entries.map((e) => e.slotId)).toEqual(['s3', 's4'])
    expect(new Set(entries.map((e) => e.blockKey))).toEqual(new Set(['mank1']))
    expect(card(trayCards([scienceDouble], [], entries), 'sci4a').count).toBe(1)
  })

  it('refuses a clash: the class busy, a teacher busy, a double across a break, another class', () => {
    const eng = card(trayCards([english], [], []), 'eng4a')
    const busy = place([], eng, '4A', 'monday', 's0')
    const sci = card(trayCards([scienceDouble], [], busy), 'sci4a')
    expect(placeCard(card(trayCards([english], [], busy), 'eng4a'), '4A', 'monday', 's0', ctx(busy)))
      .toEqual({ ok: false, reason: 'That class already has a lesson in this period.' })
    // Priya teaches 4A on Monday period 1, so a 4B lesson of hers can't go there.
    const priya4b = req({ id: 'eng4b', homeroom_id: '4B', subject_id: 'english', teacher_ids: ['priya'] })
    expect(placeCard(card(trayCards([priya4b], [], busy), 'eng4b'), '4B', 'monday', 's0', ctx(busy)))
      .toEqual({ ok: false, reason: 'A teacher of this lesson is already teaching then.' })
    expect(placeCard(sci, '4A', 'monday', 's2', ctx(busy)))
      .toEqual({ ok: false, reason: 'A 2-period lesson cannot run across a break.' })
    expect(placeCard(sci, '4A', 'monday', 's5', ctx(busy)))
      .toEqual({ ok: false, reason: 'A 2-period lesson does not fit before the end of the day.' })
    expect(placeCard(sci, '4B', 'monday', 's1', ctx(busy)))
      .toEqual({ ok: false, reason: 'This lesson belongs to another class.' })
  })

  it('counts support staff in the clash check like any teacher', () => {
    const entries = place([], card(trayCards([pt], [], []), 'pt4b'), '4B', 'friday', 's4')
    const pt4a = req({ id: 'pt4a', homeroom_id: '4A', subject_id: 'pt', teacher_ids: [SUPPORT] })
    expect(placeCard(card(trayCards([pt4a], [], entries), 'pt4a'), '4A', 'friday', 's4', ctx(entries)).ok).toBe(false)
    expect(placeCard(card(trayCards([pt4a], [], entries), 'pt4a'), '4A', 'friday', 's5', ctx(entries)).ok).toBe(true)
  })

  it('lets two split groups share a period but not the whole class', () => {
    const bio = req({ id: 'bio', homeroom_id: '11A', subject_id: 'bio', group_id: 'g-bio', teacher_ids: ['t1'] })
    const cs = req({ id: 'cs', homeroom_id: '11A', subject_id: 'cs', group_id: 'g-cs', teacher_ids: ['t2'] })
    const maths = req({ id: 'maths', homeroom_id: '11A', subject_id: 'maths', teacher_ids: ['t3'] })
    let entries = place([], card(trayCards([bio], [], []), 'bio'), '11A', 'monday', 's1')
    entries = place(entries, card(trayCards([cs], [], entries), 'cs'), '11A', 'monday', 's1')
    expect(entries.map((e) => [e.groupId, e.splitKey])).toEqual([['g-bio', '11A__monday__s1'], ['g-cs', '11A__monday__s1']])
    expect(placeCard(card(trayCards([maths], [], entries), 'maths'), '11A', 'monday', 's1', ctx(entries)).ok).toBe(false)
  })

  it('places a combined lesson in every class it gathers, once for its teacher', () => {
    const combined: CombinedClassInput[] = [{
      id: 'assembly', subjectId: 'assembly', teacherId: 'hm', teacherIds: ['hm'], roomId: 'hall', roomType: 'classroom',
      periodsPerWeek: 1, maxPerDay: 1, minBlock: 1, maxBlock: 1,
      members: [{ homeroomId: '4A', groupId: null }, { homeroomId: '4B', groupId: null }],
    }]
    const c = trayCards([], combined, [])[0]!
    expect(c).toMatchObject({ kind: 'combined', count: 1, members: [{ homeroomId: '4A' }, { homeroomId: '4B' }] })
    const entries = place([], c, '4B', 'monday', 's0')
    expect(entries.map((e) => [e.homeroomId, e.combinedKey, e.roomId])).toEqual([
      ['4A', 'assembly__monday__s0', 'hall'], ['4B', 'assembly__monday__s0', 'hall'],
    ])
    expect(trayCards([], combined, entries)).toEqual([])
    // Back to the tray: both classes come out together.
    expect(unplaceEntry(entries, entries[1]!)).toEqual([])
    expect(trayCards([], combined, [])[0]!.count).toBe(1)
  })
})

describe('taking a lesson back to the tray', () => {
  it('takes a whole double, and leaves the rest of the week alone', () => {
    let entries = place([], card(trayCards([english], [], []), 'eng4a'), '4A', 'monday', 's0')
    entries = place(entries, card(trayCards([scienceDouble], [], entries), 'sci4a'), '4A', 'monday', 's1')
    const back = unplaceEntry(entries, entries.find((e) => e.slotId === 's2')!)
    expect(back.map((e) => e.subjectId)).toEqual(['english'])
    expect(card(trayCards([english, scienceDouble], [], back), 'sci4a').count).toBe(2)
  })
})

describe('support staff in the timetable', () => {
  it('reach the solver as teachers, with their time off', () => {
    const timeOff: TimetableConstraint = {
      id: 'c1', config_id: 'cfg', scope: 'teacher', scope_id: SUPPORT, homeroom_id: null,
      type: 'time_off', value: null, day: 'monday', slot_id: 's0', created_at: '', updated_at: '',
    }
    const p = buildSolverPayload({ config, slots: SLOTS, requirements: [pt], unavailability: [], rooms: [], constraints: [timeOff] })
    expect(p.lessons).toHaveLength(2)
    expect(p.lessons.every((l) => l.teacherIds.includes(SUPPORT))).toBe(true)
    expect(JSON.stringify(p)).toContain(`"${SUPPORT}":["monday__s0"]`)
  })

  it('list once each, labelled, whichever side a converted person is on', () => {
    const profile = (id: string, banned = false) => ({ id, full_name: id, email: `${id}@s.in`, role: 'teacher', is_banned: banned, created_at: '', updated_at: '' }) as UserProfile
    const support = (id: string, is_active = true) => ({ id, full_name: id, is_active, created_at: '', updated_at: '' }) as SupportStaff
    const list = mergeTimetableStaff(
      [profile('anita'), profile('moved', true)],
      [support('moved'), support('ravi'), support('given-login', false)],
    )
    expect(list.map((t) => [t.id, t.is_support_staff ?? false, t.display_role ?? null])).toEqual([
      ['anita', false, null], ['moved', true, 'Support staff'], ['ravi', true, 'Support staff'],
    ])
  })
})
