'use client'

import { guardBackdrop } from '@/lib/modalGuard'
import { useDiscardGuard } from '@/components/ui/DiscardPrompt'
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { GrowIn } from '@/components/ui/Grow'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  X, Clock, Calendar, Repeat, Users, Plus, Trash2, AlertTriangle, Loader2, CalendarClock,
} from 'lucide-react'
import { UserProfile } from '@/lib/supabase'
import {
  DayTimingGroupInput, DayTimingScope, fetchDayTimingsByScope, saveDayTimings,
  recomputePendingAttendance, shiftDay, defaultRuleStart,
} from '@/lib/attendance'
import { fetchTeamStaffById } from '@/lib/teams'
import { SHEET_MOTION } from '@/lib/sheetMotion'
import StaffAdder from '@/components/attendance/StaffAdder'

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] // index matches JS Date#getDay()

interface GroupDraft {
  key: string
  label: string
  lateCutoff: string
  checkoutCutoff: string
  teamIds: string[]
  manualIds: string[]
  excludedIds: string[]
}

function toHHMM(time: string | null | undefined): string {
  if (!time) return ''
  return time.slice(0, 5)
}

let draftKeySeq = 0
function nextDraftKey() {
  draftKeySeq += 1
  return `draft-${draftKeySeq}`
}

const chipBase = 'px-3 py-1.5 rounded-lg text-xs font-medium transition-all'
const chipActive = 'bg-[#27272A] text-white'
const chipInactive = 'bg-[#F5F5F5] text-[#52525B] active:bg-[#E4E4E7]'

interface Props {
  initialDate: string
  /** The school's today ('YYYY-MM-DD'): a cutoff starts today or later, never in the past. */
  todayStr: string
  /** Opens the modal already scoped to an existing rule (e.g. editing from a management list). */
  initialScope?: DayTimingScope
  teams: { id: string; name: string }[]
  allStaff: UserProfile[]
  onClose: () => void
  onSaved: () => void
}

export default function DayTimingModal({
  initialDate, todayStr, initialScope, teams, allStaff, onClose, onSaved,
}: Props) {
  const [scopeKind, setScopeKind] = useState<'date' | 'weekday'>(initialScope?.type ?? 'date')
  const [scopeDate, setScopeDate] = useState(initialScope?.type === 'date' ? initialScope.date : (initialDate < todayStr ? todayStr : initialDate))
  // When a weekly rule starts: tomorrow unless the admin picks another day.
  // Days before it keep the cutoffs they were scored with; the database
  // refuses a start in the past.
  const [startDate, setStartDate] = useState(() => defaultRuleStart(todayStr))
  // The ids of the rules on screen, so a save made while someone else changed
  // them is refused rather than overwriting their change.
  const [loadedIds, setLoadedIds] = useState<string[] | undefined>(undefined)
  const [scopeWeekdays, setScopeWeekdays] = useState<number[]>(initialScope?.type === 'weekday' ? [initialScope.weekday] : [])

  const [applyMode, setApplyMode] = useState<'everyone' | 'teams'>('everyone')
  const [everyoneLate, setEveryoneLate] = useState('')
  const [everyoneCheckout, setEveryoneCheckout] = useState('')
  const [groups, setGroups] = useState<GroupDraft[]>([])
  const [hasExistingRule, setHasExistingRule] = useState(false)
  const [loadingExisting, setLoadingExisting] = useState(false)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const teamCacheRef = useRef<Map<string, UserProfile[]>>(new Map())
  const [, forceRerender] = useState(0)

  const staffById = useMemo(() => new Map(allStaff.map(s => [s.id, s])), [allStaff])

  // ── Load whatever rule already exists for the current scope ────────────────
  const loadExistingForScope = useCallback(async (scope: DayTimingScope) => {
    setLoadingExisting(true)
    const rules = await fetchDayTimingsByScope(scope)
    setLoadedIds(rules.map(r => r.id))
    const everyoneRule = rules.find(r => r.is_default) ?? null
    const overrideRules = rules.filter(r => !r.is_default)

    setHasExistingRule(rules.length > 0)
    if (overrideRules.length > 0) {
      setApplyMode('teams')
      setGroups(overrideRules.map(g => ({
        key: nextDraftKey(),
        label: g.label,
        lateCutoff: toHHMM(g.late_cutoff),
        checkoutCutoff: toHHMM(g.checkout_cutoff),
        teamIds: [],
        manualIds: [...g.staff_ids],
        excludedIds: [],
      })))
      setEveryoneLate(''); setEveryoneCheckout('')
    } else if (everyoneRule) {
      setApplyMode('everyone')
      setEveryoneLate(toHHMM(everyoneRule.late_cutoff))
      setEveryoneCheckout(toHHMM(everyoneRule.checkout_cutoff))
      setGroups([])
    } else {
      setApplyMode('everyone')
      setEveryoneLate(''); setEveryoneCheckout('')
      setGroups([])
    }
    setLoadingExisting(false)
  }, [])

  const singleWeekday = scopeKind === 'weekday' && scopeWeekdays.length === 1 ? scopeWeekdays[0] : null

  useEffect(() => {
    if (scopeKind === 'date') {
      loadExistingForScope({ type: 'date', date: scopeDate })
      return
    }
    if (singleWeekday !== null) {
      loadExistingForScope({ type: 'weekday', weekday: singleWeekday })
      return
    }
    // Zero or multiple weekdays selected at once — nothing unambiguous to prefill.
    setLoadedIds(undefined)
    setHasExistingRule(false)
    setApplyMode('everyone')
    setEveryoneLate(''); setEveryoneCheckout('')
    setGroups([])
  }, [scopeKind, scopeDate, singleWeekday, loadExistingForScope])

  const toggleWeekday = (d: number) =>
    setScopeWeekdays(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]))

  // ── Team-override membership helpers ────────────────────────────────────────

  const ensureTeamLoaded = useCallback((teamId: string) => {
    if (teamCacheRef.current.has(teamId)) return
    fetchTeamStaffById(teamId).then(members => {
      teamCacheRef.current.set(teamId, members.filter(m => !m.attendance_hidden))
      forceRerender(v => v + 1)
    })
  }, [])

  useEffect(() => {
    for (const g of groups) {
      for (const tid of g.teamIds) ensureTeamLoaded(tid)
    }
  }, [groups, ensureTeamLoaded])

  const effectiveIds = useCallback((g: GroupDraft): Set<string> => {
    const s = new Set<string>()
    for (const tid of g.teamIds) {
      const members = teamCacheRef.current.get(tid) ?? []
      for (const m of members) s.add(m.id)
    }
    for (const id of g.manualIds) s.add(id)
    for (const id of g.excludedIds) s.delete(id)
    return s
  }, [])

  const groupEffective = useMemo(
    () => groups.map(g => ({ key: g.key, label: g.label, ids: effectiveIds(g) })),
    [groups, effectiveIds]
  )

  const conflicts = useMemo(() => {
    const byStaff = new Map<string, string[]>()
    for (const { key, ids } of groupEffective) {
      for (const id of ids) {
        if (!byStaff.has(id)) byStaff.set(id, [])
        byStaff.get(id)!.push(key)
      }
    }
    const result: { staffId: string; groupKeys: string[] }[] = []
    for (const [staffId, keys] of byStaff) {
      if (keys.length > 1) result.push({ staffId, groupKeys: keys })
    }
    return result
  }, [groupEffective])

  const addGroup = () => {
    setGroups(prev => [...prev, {
      key: nextDraftKey(), label: `Override ${prev.length + 1}`, lateCutoff: '', checkoutCutoff: '',
      teamIds: [], manualIds: [], excludedIds: [],
    }])
  }

  const removeGroup = (key: string) => setGroups(prev => prev.filter(g => g.key !== key))

  const updateGroup = (key: string, patch: Partial<GroupDraft>) =>
    setGroups(prev => prev.map(g => (g.key === key ? { ...g, ...patch } : g)))

  const toggleTeam = (groupKey: string, teamId: string) => {
    ensureTeamLoaded(teamId)
    setGroups(prev => prev.map(g => g.key === groupKey
      ? { ...g, teamIds: g.teamIds.includes(teamId) ? g.teamIds.filter(t => t !== teamId) : [...g.teamIds, teamId] }
      : g))
  }

  // A teacher picked by hand, on top of (or instead of) whole teams. Undoes an
  // earlier removal of the same person, so the two never disagree.
  const includeStaff = (groupKey: string, staffId: string) => {
    setGroups(prev => prev.map(g => (g.key === groupKey
      ? { ...g, manualIds: [...new Set([...g.manualIds, staffId])], excludedIds: g.excludedIds.filter(id => id !== staffId) }
      : g)))
  }

  const excludeStaff = (groupKey: string, staffId: string) => {
    setGroups(prev => prev.map(g => (g.key === groupKey
      ? { ...g, manualIds: g.manualIds.filter(id => id !== staffId), excludedIds: [...new Set([...g.excludedIds, staffId])] }
      : g)))
  }

  const resolveConflict = (staffId: string, keepGroupKey: string, groupKeys: string[]) => {
    setGroups(prev => prev.map(g => {
      if (!groupKeys.includes(g.key) || g.key === keepGroupKey) return g
      return {
        ...g,
        manualIds: g.manualIds.filter(id => id !== staffId),
        excludedIds: g.excludedIds.includes(staffId) ? g.excludedIds : [...g.excludedIds, staffId],
      }
    }))
  }

  // ── Scopes this save/clear should apply to ──────────────────────────────────
  const activeScopes = useMemo((): DayTimingScope[] => (
    scopeKind === 'date'
      ? [{ type: 'date', date: scopeDate }]
      : scopeWeekdays.map(w => ({ type: 'weekday', weekday: w }))
  ), [scopeKind, scopeDate, scopeWeekdays])

  const canSave = !saving && activeScopes.length > 0 &&
    (applyMode === 'everyone'
      ? !!(everyoneLate && everyoneCheckout)
      : conflicts.length === 0 &&
        groups.some(g => effectiveIds(g).size > 0) &&
        groups.every(g => effectiveIds(g).size === 0 || (!!g.lateCutoff && !!g.checkoutCutoff && !!g.label.trim())))

  // A one-date rule is in force from now; a weekly one from the start picked.
  const saveOptions = () => ({
    from: scopeKind === 'weekday' ? startDate : todayStr,
    expected: activeScopes.length === 1 ? loadedIds : undefined,
  })

  const handleSave = async () => {
    setError(null)
    if (activeScopes.length === 0) { setError('Pick a date, or at least one weekday to repeat on.'); return }

    let payload: DayTimingGroupInput[]
    if (applyMode === 'everyone') {
      if (!everyoneLate || !everyoneCheckout) { setError('Set both a late cutoff and a checkout cutoff.'); return }
      payload = [{ label: 'Everyone', is_default: true, late_cutoff: everyoneLate, checkout_cutoff: everyoneCheckout, staff_ids: [] }]
    } else {
      if (conflicts.length > 0) { setError('Resolve the highlighted conflicts before saving.'); return }
      payload = []
      for (const g of groups) {
        const ids = [...effectiveIds(g)]
        if (ids.length === 0) continue
        if (!g.lateCutoff || !g.checkoutCutoff) { setError(`Set a late cutoff and checkout cutoff for "${g.label || 'override'}".`); return }
        payload.push({ label: g.label.trim() || 'Override', is_default: false, late_cutoff: g.lateCutoff, checkout_cutoff: g.checkoutCutoff, staff_ids: ids })
      }
      if (payload.length === 0) { setError('Add at least one team or teacher, or switch to "Everyone".'); return }
    }

    setSaving(true)
    const results = await Promise.all(activeScopes.map(scope => saveDayTimings(scope, payload, saveOptions())))
    const failed = results.find(r => !r.ok)
    if (failed) { setSaving(false); setError(failed.error ?? 'Failed to save. Please try again.'); return }
    // A cutoff that starts today re-scores today's punches; nothing earlier.
    await recomputePendingAttendance()
    setSaving(false)
    onSaved(); onClose()
  }

  const handleClear = async () => {
    if (activeScopes.length === 0) return
    setError(null)
    setSaving(true)
    const results = await Promise.all(activeScopes.map(scope => saveDayTimings(scope, [], saveOptions())))
    const failed = results.find(r => !r.ok)
    if (failed) { setSaving(false); setError(failed.error ?? 'Failed to clear. Please try again.'); return }
    // Ending an override puts the days from its end on the school-wide cutoffs.
    await recomputePendingAttendance()
    setSaving(false)
    onSaved(); onClose()
  }

  const tomorrowStr = shiftDay(todayStr, 1)
  const nextWeekStr = shiftDay(todayStr, 7)

  const guard = useDiscardGuard(onClose)

  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4 bg-[#18181B]/50"
        onClick={guardBackdrop(onClose)}
      >
        <motion.div
          {...SHEET_MOTION} // slides, never fades — see lib/sheetMotion
          className="relative bg-white border border-[#D4D4D8] w-full sm:max-w-xl flex flex-col overflow-hidden shadow-[0_24px_60px_-20px_rgba(24,24,27,.55)]"
          style={{ maxHeight: '92dvh' }}
          onClick={e => e.stopPropagation()} {...guard.trackEdits}
        >
          {/* Drag handle — mobile only */}
          <div className="flex justify-center pt-3 pb-1 sm:hidden flex-shrink-0">
            <div className="w-10 h-1.5 rounded-full bg-[#D4D4D8]" />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between gap-2 relative z-[3] px-4 sm:px-5 py-3 sm:py-4 flex-shrink-0 border-b border-[#E4E4E7]">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-[#27272A] flex items-center justify-center flex-shrink-0">
                <Clock size={18} className="text-[#B8983C]" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-[1.05rem] sm:text-[1.15rem] font-bold text-[#18181B] leading-tight headline truncate">Attendance Cutoffs</h2>
                <p className="text-[11px] sm:text-xs text-[#A1A1AA] truncate">Late &amp; checkout overrides</p>
              </div>
            </div>
            <button
              onClick={guard.requestClose}
              aria-label="Close"
              className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 text-[#71717A] hover:text-[#18181B] hover:bg-[#F5F5F5] border border-[#E4E4E7] transition-colors"
            >
              <X size={18} />
            </button>
          </div>

          {/* Scrollable body */}
          <div className="relative z-[3] overflow-y-auto overscroll-contain flex-1 px-4 sm:px-5 py-4 space-y-5 bg-[#FDFCF9]">
            {/* When */}
            <div className="space-y-2">
              <label className="text-[12.5px] font-semibold text-[#52525B] flex items-center gap-1.5">
                <Calendar size={12} /> When
              </label>
              <div className="grid grid-cols-2 gap-1 bg-[#F5F5F5] rounded-lg p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setScopeKind('date')}
                  className={`py-1.5 rounded-md transition-all ${scopeKind === 'date' ? 'bg-white text-[#3F3F46] shadow-sm' : 'text-[#A1A1AA]'}`}
                >
                  This date
                </button>
                <button
                  type="button"
                  onClick={() => setScopeKind('weekday')}
                  className={`py-1.5 rounded-md transition-all flex items-center justify-center gap-1 ${scopeKind === 'weekday' ? 'bg-white text-[#3F3F46] shadow-sm' : 'text-[#A1A1AA]'}`}
                >
                  <Repeat size={11} /> Every week
                </button>
              </div>

              {scopeKind === 'date' ? (
                <>
                  <div className="flex gap-2 flex-wrap">
                    {[
                      { label: 'Today', value: todayStr },
                      { label: 'Tomorrow', value: tomorrowStr },
                      { label: 'Next Week', value: nextWeekStr },
                    ].map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setScopeDate(opt.value)}
                        className={`${chipBase} ${scopeDate === opt.value ? chipActive : chipInactive}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="date"
                    value={scopeDate}
                    min={todayStr}
                    onChange={e => setScopeDate(e.target.value)}
                    className="w-full border border-[#E4E4E7] rounded-lg px-4 py-3 text-base sm:text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                  />
                  <p className="text-[11px] text-[#A1A1AA] pl-0.5">Today or a day ahead. A day that has passed keeps the cutoffs it was scored with; correct one person&apos;s day by hand on the staff attendance page.</p>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-7 gap-1.5">
                    {WEEKDAY_SHORT.map((label, i) => {
                      const active = scopeWeekdays.includes(i)
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => toggleWeekday(i)}
                          className={`py-2 rounded-lg text-xs font-medium transition-all border ${
                            active
                              ? 'bg-[#27272A] text-white border-[#27272A] shadow-sm'
                              : 'bg-[#F5F5F5] text-[#52525B] border-[#E4E4E7] active:bg-[#F5F5F5]'
                          }`}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-[11px] text-[#A1A1AA] pl-0.5">
                    {scopeWeekdays.length === 0
                      ? 'Pick one or more days — the rule repeats on those days every week.'
                      : 'A specific date’s override (if any) still wins over this repeating rule for that day, and a team’s rule wins over everyone’s.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="flex-1 text-xs text-[#71717A] font-medium">Starts</span>
                    {[
                      { label: 'Today', value: todayStr },
                      { label: 'Tomorrow', value: tomorrowStr },
                    ].map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setStartDate(opt.value)}
                        className={`${chipBase} ${startDate === opt.value ? chipActive : chipInactive}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <input
                      type="date"
                      value={startDate}
                      min={todayStr}
                      onChange={e => setStartDate(e.target.value < todayStr ? todayStr : e.target.value)}
                      aria-label="Starts"
                      className="w-[9.5rem] border border-[#E4E4E7] rounded-lg px-3 py-2 text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                    />
                  </div>
                  <p className="text-[11px] text-[#A1A1AA] pl-0.5">The weeks before keep their cutoffs. Changing this rule later ends this version the day before the new one starts.</p>
                </>
              )}
            </div>

            {/* Apply to */}
            <div className="space-y-2">
              <label className="text-[12.5px] font-semibold text-[#52525B] flex items-center gap-1.5">
                <Users size={12} /> Apply to
              </label>
              <div className="grid grid-cols-2 gap-1 bg-[#F5F5F5] rounded-lg p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setApplyMode('everyone')}
                  className={`py-1.5 rounded-md transition-all ${applyMode === 'everyone' ? 'bg-white text-[#3F3F46] shadow-sm' : 'text-[#A1A1AA]'}`}
                >
                  Everyone
                </button>
                <button
                  type="button"
                  onClick={() => setApplyMode('teams')}
                  className={`py-1.5 rounded-md transition-all ${applyMode === 'teams' ? 'bg-white text-[#3F3F46] shadow-sm' : 'text-[#A1A1AA]'}`}
                >
                  Teams &amp; teachers
                </button>
              </div>

              {loadingExisting ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-[#A1A1AA]">
                  <Loader2 size={13} className="animate-spin" /> Checking existing rule…
                </div>
              ) : applyMode === 'everyone' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs text-[#71717A] mb-1.5 font-medium">Late after</p>
                    <input
                      type="time" value={everyoneLate} onChange={e => setEveryoneLate(e.target.value)}
                      className="w-full border border-[#E4E4E7] rounded-lg px-3 py-3 text-base sm:text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                    />
                  </div>
                  <div>
                    <p className="text-xs text-[#71717A] mb-1.5 font-medium">Half day before</p>
                    <input
                      type="time" value={everyoneCheckout} onChange={e => setEveryoneCheckout(e.target.value)}
                      className="w-full border border-[#E4E4E7] rounded-lg px-3 py-3 text-base sm:text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {conflicts.length > 0 && (
                    <div className="border border-[#B8983C]/50 border-l-4 border-l-[#B8983C] bg-white p-3 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle size={14} className="text-[#B8983C] flex-shrink-0" />
                        <p className="text-xs font-semibold text-[#27272A]">
                          {conflicts.length} teacher{conflicts.length > 1 ? 's' : ''} landed in more than one team, so it isn&apos;t clear which cutoff applies — choose one for each
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        {conflicts.map(({ staffId, groupKeys }) => {
                          const staff = staffById.get(staffId)
                          return (
                            <div key={staffId} className="flex items-center justify-between gap-2 bg-[#F5F5F5] border border-[#E4E4E7] rounded-lg px-2.5 py-1.5">
                              <span className="text-xs font-medium text-[#3F3F46] truncate">{staff?.full_name ?? 'Unknown staff'}</span>
                              <div className="flex items-center gap-1 flex-shrink-0 flex-wrap justify-end">
                                {groupKeys.map(gk => {
                                  const g = groups.find(x => x.key === gk)
                                  return (
                                    <button
                                      key={gk}
                                      onClick={() => resolveConflict(staffId, gk, groupKeys)}
                                      className="text-[10px] font-semibold px-2 py-1 border border-[#E4E4E7] text-[#52525B] hover:bg-[#F5F5F5] hover:border-[#B8983C]/50 hover:text-[#27272A] rounded-md transition-colors"
                                    >
                                      Keep under &quot;{g?.label || 'Override'}&quot;
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {groups.length === 0 ? (
                    <p className="text-[11px] text-[#A1A1AA] border border-dashed border-[#E4E4E7] rounded-lg px-3 py-3 text-center">
                      No groups yet. Add one to give some teachers a different cutoff.
                    </p>
                  ) : (
                    groups.map(g => {
                      const ids = [...effectiveIds(g)]
                      return (
                        <div key={g.key} className="bg-white border border-[#E4E4E7] p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11.5px] font-semibold text-[#71717A]">Group</p>
                            <button onClick={() => removeGroup(g.key)} className="p-1 text-[#D4D4D8] hover:text-[#27272A] transition-colors">
                              <Trash2 size={14} />
                            </button>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#A1A1AA] mb-1">Name</p>
                            <input
                              value={g.label}
                              onChange={e => updateGroup(g.key, { label: e.target.value })}
                              placeholder="e.g. Exam Duty"
                              className="w-full border border-[#E4E4E7] rounded-lg px-3 py-2 text-sm font-medium bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-3 pl-1">
                            <div>
                              <p className="text-[11px] text-[#A1A1AA] mb-1">Late after</p>
                              <input
                                type="time" value={g.lateCutoff} onChange={e => updateGroup(g.key, { lateCutoff: e.target.value })}
                                className="w-full border border-[#E4E4E7] rounded-lg px-2.5 py-2 text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                              />
                            </div>
                            <div>
                              <p className="text-[11px] text-[#A1A1AA] mb-1">Half day before</p>
                              <input
                                type="time" value={g.checkoutCutoff} onChange={e => updateGroup(g.key, { checkoutCutoff: e.target.value })}
                                className="w-full border border-[#E4E4E7] rounded-lg px-2.5 py-2 text-sm bg-[#F5F5F5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B8983C]/40 focus:border-[#27272A] transition-colors"
                              />
                            </div>
                          </div>

                          <div className="pl-1">
                            <p className="text-[10px] text-[#A1A1AA] mb-1">Add teachers from a team</p>
                            <div className="flex flex-wrap gap-1.5">
                              {teams.map(t => {
                                const active = g.teamIds.includes(t.id)
                                return (
                                  <button
                                    key={t.id}
                                    onClick={() => toggleTeam(g.key, t.id)}
                                    className={`text-[11px] font-medium px-2 py-1 rounded-full border transition-colors ${
                                      active ? 'bg-[#27272A] text-white border-[#27272A]' : 'border-[#E4E4E7] text-[#52525B] hover:bg-[#F5F5F5]'
                                    }`}
                                  >
                                    {t.name}
                                  </button>
                                )
                              })}
                            </div>
                          </div>

                          <div className="pl-1">
                            <p className="text-[10px] text-[#A1A1AA] mb-1">Add individual teachers</p>
                            <StaffAdder allStaff={allStaff} selectedIds={new Set(ids)} onAdd={id => includeStaff(g.key, id)} />
                          </div>

                          {ids.length > 0 && (
                            <div className="pl-1">
                              <p className="text-[10px] text-[#A1A1AA] mb-1">
                                {ids.length} teacher{ids.length === 1 ? '' : 's'}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {ids.map(id => {
                                  const staff = staffById.get(id)
                                  const conflicted = conflicts.some(c => c.staffId === id && c.groupKeys.includes(g.key))
                                  return (
                                    <span
                                      key={id}
                                      className={`flex items-center gap-1 text-[11px] pl-2 pr-1 py-0.5 rounded-full border ${
                                        conflicted ? 'bg-[#FDFCF9] border-[#B8983C] text-[#27272A]' : 'bg-[#F5F5F5] border-[#E4E4E7] text-[#52525B]'
                                      }`}
                                    >
                                      {staff?.full_name ?? 'Unknown'}
                                      <button onClick={() => excludeStaff(g.key, id)} className="hover:text-[#27272A]">
                                        <X size={10} />
                                      </button>
                                    </span>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}

                  <button
                    type="button"
                    onClick={addGroup}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-dashed border-[#B8983C]/50 text-[#27272A] text-xs font-semibold hover:bg-[#F5F5F5] transition-colors"
                  >
                    <Plus size={13} /> Add another group
                  </button>
                </div>
              )}
            </div>

            <GrowIn show={!!error}><p className="text-xs text-[#27272A] bg-white border border-[#E4E4E7] border-l-4 border-l-[#B8983C] px-3 py-2">{error}</p></GrowIn>

            <div className="h-1" />
          </div>

          {/* Sticky footer */}
          <div
            className="relative z-[3] flex items-center gap-2 px-4 sm:px-5 py-3 flex-shrink-0 border-t border-[#E4E4E7] bg-white"
            style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
          >
            {hasExistingRule && (
              <button
                type="button"
                onClick={handleClear}
                disabled={saving}
                title="Clear this override"
                className="flex-shrink-0 p-3 text-[#A1A1AA] hover:text-[#F5F5F5] hover:bg-[#27272A] border border-[#E4E4E7] rounded-lg transition-colors disabled:opacity-50"
              >
                <Trash2 size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-[#27272A] hover:bg-[#18181B] border-b-2 border-[#B8983C] text-[#F5F5F5] font-semibold py-3 transition-colors disabled:opacity-50 text-sm"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <CalendarClock size={16} />}
              {saving ? 'Saving…' : 'Save Cutoffs'}
            </button>
          </div>
        </motion.div>
        {guard.prompt}
      </motion.div>
    </AnimatePresence>,
    document.body
  )
}
