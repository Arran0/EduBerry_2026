// Manual mode on the master grid (src/components/timetable/ManualTray.tsx): the
// periods a requirement or a combined lesson still asks for, as cards in a tray
// under the grid, and placing or taking back one card by hand.
//
// What is left to place is exactly what the generator would place: the same
// expansion into blocks (expandBlocks / expandCombined), counted against every
// entry already in the week. A card placed by hand is pinned, so the generator
// builds around it and "Clear unpinned" leaves it alone.

import { expandBlocks, expandCombined } from './generator'
import { teacherIdsOf } from './types'
import type { CombinedClassInput, PeriodSlot, PlacedEntry, Requirement, Weekday } from './types'

/** One stack of identical cards: "English · 4A ×5". */
export interface TrayCard {
  /** Stable while the stack exists: the requirement or combined lesson, and the block size. */
  key: string
  kind: 'requirement' | 'combined'
  /** The requirement's id, or the combined lesson's. */
  sourceId: string
  subjectId: string
  teacherIds: string[]
  roomId: string | null
  /** Periods one card covers: 2 for a double. */
  size: number
  /** Cards in the stack still to place. */
  count: number
  /** The classes (and split groups) the card fills: one for a requirement. */
  members: { homeroomId: string; groupId: string | null }[]
}

/** The tray: every period still to place, stacked by requirement and block size. */
export function trayCards(
  requirements: Requirement[],
  combined: CombinedClassInput[],
  entries: PlacedEntry[],
): TrayCard[] {
  const stacks = new Map<string, TrayCard>()
  for (const b of expandBlocks(requirements, entries)) {
    const key = `req:${b.requirementId}:${b.size}`
    const have = stacks.get(key)
    if (have) { have.count++; continue }
    stacks.set(key, {
      key, kind: 'requirement', sourceId: b.requirementId, subjectId: b.subjectId,
      teacherIds: b.teacherIds, roomId: null, size: b.size, count: 1,
      members: [{ homeroomId: b.homeroomId, groupId: b.groupId }],
    })
  }
  for (const u of expandCombined(combined, entries)) {
    const key = `cmb:${u.combinedId}:${u.size}`
    const have = stacks.get(key)
    if (have) { have.count++; continue }
    stacks.set(key, {
      key, kind: 'combined', sourceId: u.combinedId, subjectId: u.subjectId,
      teacherIds: u.teacherIds, roomId: u.roomId, size: u.size, count: 1, members: u.members,
    })
  }
  return [...stacks.values()]
}

/** Periods still to place for one requirement (what it asks per week minus what is placed). */
export function unplacedFor(requirementId: string, cards: TrayCard[]): number {
  return cards
    .filter((c) => c.kind === 'requirement' && c.sourceId === requirementId)
    .reduce((n, c) => n + c.count * c.size, 0)
}

export interface PlaceContext {
  entries: PlacedEntry[]
  /** The teaching periods of the class's week, in order (ScheduleWeek.slots). */
  weekSlots: (homeroomId: string) => PeriodSlot[]
  /** Periods of other bell schedules with the same number (buildSchedules().clash). */
  slotClash?: Map<string, string[]>
  /** A fresh id for a double's block key. */
  newKey?: () => string
}

export type PlaceResult = { ok: true; entries: PlacedEntry[] } | { ok: false; reason: string }

const WHOLE = '__whole__'
const layer = (groupId: string | null | undefined) => groupId ?? WHOLE

/**
 * Puts one card of the stack at a period, starting there for a double. Refused,
 * with the reason, when the class (or group) already has a lesson there, a
 * teacher is already teaching then, or a double would run off the day or
 * across a break. Time off is not refused: the grid shows it in red, as it
 * shows every clash.
 */
export function placeCard(
  card: TrayCard, homeroomId: string, day: Weekday, slotId: string, ctx: PlaceContext,
): PlaceResult {
  if (card.count <= 0) return { ok: false, reason: 'Every period of this lesson is already placed.' }
  if (!card.members.some((m) => m.homeroomId === homeroomId)) {
    return { ok: false, reason: 'This lesson belongs to another class.' }
  }

  // The run of periods the card covers, in every member class's week.
  const runs = new Map<string, string[]>()
  for (const m of card.members) {
    if (runs.has(m.homeroomId)) continue
    const week = ctx.weekSlots(m.homeroomId)
    const start = week.findIndex((s) => s.id === slotId)
    if (start < 0) return { ok: false, reason: 'That class has no lesson in this period.' }
    const run = week.slice(start, start + card.size)
    if (run.length < card.size) return { ok: false, reason: `A ${card.size}-period lesson does not fit before the end of the day.` }
    for (let i = 1; i < run.length; i++) {
      if (run[i].position !== run[i - 1].position + 1) {
        return { ok: false, reason: `A ${card.size}-period lesson cannot run across a break.` }
      }
    }
    runs.set(m.homeroomId, run.map((s) => s.id))
  }

  const canon = (id: string) => {
    const ids = ctx.slotClash?.get(id)
    if (!ids || ids.length <= 1) return id
    return ids.reduce((min, x) => (x < min ? x : min), id)
  }

  for (const m of card.members) {
    for (const sid of runs.get(m.homeroomId)!) {
      const taken = ctx.entries.some((e) =>
        e.homeroomId === m.homeroomId && e.day === day && e.slotId === sid &&
        (layer(e.groupId) === WHOLE || layer(m.groupId) === WHOLE || layer(e.groupId) === layer(m.groupId)))
      if (taken) return { ok: false, reason: 'That class already has a lesson in this period.' }
    }
  }

  const teachers = new Set(card.teacherIds)
  if (teachers.size > 0) {
    const cells = new Set([...runs.values()].flat().map((sid) => canon(sid)))
    const busy = ctx.entries.find((e) =>
      e.day === day && cells.has(canon(e.slotId)) && teacherIdsOf(e).some((t) => teachers.has(t)))
    if (busy) return { ok: false, reason: 'A teacher of this lesson is already teaching then.' }
  }

  const blockKey = card.size > 1 ? `man${(ctx.newKey ?? defaultKey)()}` : null
  const made: PlacedEntry[] = []
  for (const m of card.members) {
    runs.get(m.homeroomId)!.forEach((sid) => {
      made.push({
        homeroomId: m.homeroomId, day, slotId: sid, subjectId: card.subjectId,
        teacherId: card.teacherIds[0] ?? null, teacherIds: card.teacherIds,
        roomId: card.roomId, isLocked: true,
        groupId: m.groupId,
        splitKey: card.kind === 'requirement' && m.groupId ? `${m.homeroomId}__${day}__${sid}` : null,
        combinedKey: card.kind === 'combined' ? `${card.sourceId}__${day}__${sid}` : null,
        blockKey,
      })
    })
  }
  return { ok: true, entries: [...ctx.entries, ...made] }
}

let seq = 0
const defaultKey = () => `${Date.now().toString(36)}${(++seq).toString(36)}`

/**
 * Takes a lesson out of the week and back into the tray: the whole double, and
 * every class of a combined lesson, go together.
 */
export function unplaceEntry(entries: PlacedEntry[], entry: PlacedEntry): PlacedEntry[] {
  const same = (e: PlacedEntry) =>
    e.homeroomId === entry.homeroomId && e.day === entry.day && e.slotId === entry.slotId &&
    layer(e.groupId) === layer(entry.groupId) && (e.combinedKey ?? null) === (entry.combinedKey ?? null)
  const combinedKeys = new Set<string>()
  if (entry.combinedKey) combinedKeys.add(entry.combinedKey)
  if (entry.blockKey) {
    for (const e of entries) if (e.blockKey === entry.blockKey && e.combinedKey) combinedKeys.add(e.combinedKey)
  }
  return entries.filter((e) =>
    !same(e) &&
    !(entry.blockKey && e.blockKey === entry.blockKey) &&
    !(e.combinedKey && combinedKeys.has(e.combinedKey)))
}
