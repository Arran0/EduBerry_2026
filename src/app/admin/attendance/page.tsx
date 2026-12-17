'use client'

// ─────────────────────────────────────────────────────────────────────────────
// Attendance rules and reports, in three parts.
//
// Staff — how a staff check-in is scored:
//   Timing           — the school-wide late and checkout cutoffs.
//   Exceptions       — cutoff overrides, holidays and non-working days, each
//                      for one date or repeating on a weekday.
//   Groups           — named slices of the staff, each able to keep its own
//                      holiday calendar.
//   Calendars        — whole-year holiday lists, typed in or uploaded.
//   Who is tracked   — the people left out of attendance lists and counts.
//
// Students — the class register:
//   Groups           — named sets of homerooms (a wing, a grade band, a shift).
//   Calendars        — holiday lists for every class or chosen groups; the
//                      register shows the holiday on those days.
//
// QR — the school's QR attendance switch and the printable QR cards; the
//   camera buttons sit on the class register and the staff report
//   (attendance_qr_cards.sql).
//
// Reports — the late, absence and time tracking documents, for school staff
//   and support staff (they were the Documents button on the staff
//   attendance page, which offered no support staff).
//
// Cutoffs apply from the date they are set: each keeps its start, who set it
// and when, and a change never re-scores a day before its start
// (0027_attendance_cutoff_history.sql).
//
// Was the Attendance tab of App Settings; it is its own page in Admin Space
// now. Geofence exemptions moved to the Geofencing page, beside the fence they
// exempt people from.
// ─────────────────────────────────────────────────────────────────────────────

import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  X, Ban, CalendarOff, Clock, Clock3, EyeOff, Loader2, Pencil, Plus, Repeat, Trash2, Users, CalendarClock, Briefcase,
  GraduationCap, FileText, History, HardHat, AlarmClock, UserX, Timer, ChevronRight, Check, Minus, QrCode, Printer,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import ProtectedLayout from '@/components/ProtectedLayout'
import { useAuth } from '@/contexts/AuthContext'
import { ATTENDANCE_RULES_BANNER_DEFAULT } from '@/lib/pageConfig'
import {
  fetchAttendanceConfig, saveAttendanceConfig, AttendanceConfig,
  fetchAllStaff, setStaffAttendanceVisibility,
  fetchAllDayTimingRules, fetchAllTrackedStaff, saveDayTimings,
  DayTimingScope, DayTimingScopeType,
  fetchAllHolidayRules, saveHolidays,
  fetchAllNonWorkingDayRules, saveNonWorkingDays,
  recomputePendingAttendance, fetchCutoffHistory, CutoffVersion, defaultRuleStart,
  DayTimingGroup, HolidayGroup, NonWorkingDayGroup,
} from '@/lib/attendance'
import type { ReportKind } from '@/lib/attendanceReports'
import { useSchoolClock } from '@/hooks/useSchoolClock'
import { fetchTeamsForDropdown } from '@/lib/teams'
import { fetchAllHomerooms, Homeroom } from '@/lib/homerooms'
import { UserProfile } from '@/lib/supabase'
import {
  AttendanceAudience, AttendanceGroup, HolidayCalendar, fetchAttendanceGroups, fetchHolidayCalendars,
} from '@/lib/attendanceCalendars'
import { AdminPage, AX, EmptyLine, Panel, PanelSkeleton, SaveButton, SearchField, Switch } from '@/components/admin/ui'
import { SmoothHeight, GrowIn } from '@/components/ui/Grow'
import { fetchQrEnabled, saveQrEnabled } from '@/lib/attendanceQr'
import { fetchBranding } from '@/lib/pageConfig'
import AttendanceGroupsPanel from '@/components/attendance/AttendanceGroupsPanel'
import HolidayCalendarsPanel from '@/components/attendance/HolidayCalendarsPanel'

const DayTimingModal = dynamic(() => import('@/components/attendance/DayTimingModal'), { ssr: false })
const HolidayModal = dynamic(() => import('@/components/attendance/HolidayModal'), { ssr: false })
const NonWorkingDayModal = dynamic(() => import('@/components/attendance/NonWorkingDayModal'), { ssr: false })
const ReportsModal = dynamic(() => import('@/components/attendance/reports/ReportsModal'), { ssr: false })
// Lazy, so the page owns its placeholder (the picker row in grey) rather than
// showing nothing until the code arrives (design language, "grow").
const QrCardSheet = lazy(() => import('@/components/attendance/qr/QrCardSheet'))

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function scopeKey(scope: DayTimingScope): string {
  return scope.type === 'weekday' ? `weekday-${scope.weekday}` : `date-${scope.date}`
}

interface ScopeGroup<T> {
  scope: DayTimingScope
  key: string
  label: string
  rows: T[]
}

// One row per rule in the DB, but the UI manages a whole scope (date or weekday)
// as a single unit — group rows back together for display. Shared by cutoffs,
// holidays and non-working days: all three use the same date/weekday split (a
// rule either applies to one exact date, or repeats every week on a given
// weekday — see add_attendance_holiday_weekday_scope.sql).
function groupRulesByScope<T extends { scope_type: DayTimingScopeType; scope_date: string | null; scope_weekday: number | null }>(
  rules: T[]
): ScopeGroup<T>[] {
  const map = new Map<string, ScopeGroup<T>>()
  for (const r of rules) {
    const scope: DayTimingScope = r.scope_type === 'weekday'
      ? { type: 'weekday', weekday: r.scope_weekday as number }
      : { type: 'date', date: r.scope_date as string }
    const key = scopeKey(scope)
    if (!map.has(key)) {
      const label = scope.type === 'weekday'
        ? `Every ${WEEKDAY_NAMES[scope.weekday]}`
        : new Date(scope.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
      map.set(key, { scope, key, label, rows: [] })
    }
    map.get(key)!.rows.push(r)
  }
  return [...map.values()]
}

type Editing = { kind: 'timing' | 'holiday' | 'nonworking'; scope: DayTimingScope | null } | null

export default function AttendanceRulesPage() {
  return (
    <ProtectedLayout adminOnly>
      <AdminPage
        settingKey="attendance_rules_banner"
        defaultBanner={ATTENDANCE_RULES_BANNER_DEFAULT}
        icon={Clock}
        backgroundIcon={CalendarClock}
        title="Attendance rules and reports"
        subtitle="Cutoffs, holidays, groups and calendars for staff and students, and the attendance reports"
        maxWidth="max-w-[1800px]"
      >
        <AttendanceHalves />
      </AdminPage>
    </ProtectedLayout>
  )
}

const HALF_STORAGE_KEY = 'attendance-rules-half'

type Part = AttendanceAudience | 'reports' | 'qr'
const isPart = (v: string | null): v is Part => v === 'staff' || v === 'student' || v === 'reports' || v === 'qr'

/** The Staff / Students / Reports switch. The choice is remembered per browser, and `?for=student` or `?for=reports` opens on that part. */
function AttendanceHalves() {
  const [half, setHalf] = useState<Part>('staff')

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('for')
    if (isPart(fromUrl)) { setHalf(fromUrl); return }
    try {
      const stored = localStorage.getItem(HALF_STORAGE_KEY)
      if (isPart(stored)) setHalf(stored)
    } catch { /* storage blocked — stay on staff */ }
  }, [])

  function choose(next: Part) {
    setHalf(next)
    try { localStorage.setItem(HALF_STORAGE_KEY, next) } catch { /* not remembered, still switched */ }
  }

  const tabs: { key: Part; label: string; short: string; icon: typeof Briefcase }[] = [
    { key: 'staff', label: 'Staff attendance', short: 'Staff', icon: Briefcase },
    { key: 'student', label: 'Student attendance', short: 'Students', icon: GraduationCap },
    { key: 'reports', label: 'Reports', short: 'Reports', icon: FileText },
    { key: 'qr', label: 'QR cards', short: 'QR', icon: QrCode },
  ]

  return (
    <div className="space-y-4 sm:space-y-5">
      <div role="tablist" aria-label="Attendance settings for" className={`${AX.sheet} p-1 grid grid-cols-4 gap-1 sm:inline-grid sm:grid-cols-4 sm:w-auto`}>
        {tabs.map(t => {
          const on = half === t.key
          const Icon = t.icon
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => choose(t.key)}
              className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 h-10 px-2 sm:px-5 rounded-lg text-[13.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8983C]/60 ${
                on ? 'bg-[#27272A] text-[#F5F5F5] border-b-2 border-[#B8983C]' : 'text-[#52525B] hover:bg-[#F5F5F5]'
              }`}
            >
              <Icon size={15} className={on ? 'text-[#B8983C]' : 'text-[#A1A1AA]'} />
              <span className="hidden sm:inline">{t.label}</span>
              <span className="sm:hidden">{t.short}</span>
            </button>
          )
        })}
      </div>
      {/* Each part grows from its skeleton, and switching parts eases between
          their heights (design language, "grow"). Printed QR cards take
          their own height on paper. */}
      <SmoothHeight className="print:!h-auto">
        {half === 'staff' ? <StaffAttendanceBody /> : half === 'student' ? <StudentAttendanceBody /> : half === 'qr' ? <QrBody /> : <ReportsBody />}
      </SmoothHeight>
    </div>
  )
}

/** The Students part in grey: its two panels side by side. */
function StudentRulesSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <PanelSkeleton rows={3} />
        <PanelSkeleton rows={3} />
      </div>
      <div className="h-[18px]" />
    </div>
  )
}

/** The Staff part in grey, row by row as it is laid out: the timing and its
 *  three kinds of exception, the history beside support staff, groups beside
 *  calendars, then who is tracked. */
function StaffRulesSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
        <PanelSkeleton rows={4} rowClass="h-[38px]" />
        <PanelSkeleton rows={2} />
        <PanelSkeleton rows={2} />
        <PanelSkeleton rows={2} />
      </div>
      <div className="h-[18px]" />
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 sm:gap-5">
        <PanelSkeleton rows={4} rowClass="h-10" />
        <PanelSkeleton rows={5} rowClass="h-5" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <PanelSkeleton rows={3} />
        <PanelSkeleton rows={3} />
      </div>
      <PanelSkeleton rows={4} />
    </div>
  )
}

/** Groups and holiday calendars for one audience, loaded together and reloaded after any change. */
function useGroupsAndCalendars(audience: AttendanceAudience) {
  const [groups, setGroups] = useState<AttendanceGroup[]>([])
  const [calendars, setCalendars] = useState<HolidayCalendar[]>([])
  const [loaded, setLoaded] = useState(false)
  const reload = async () => {
    const [g, c] = await Promise.all([fetchAttendanceGroups(audience), fetchHolidayCalendars(audience)])
    setGroups(g); setCalendars(c); setLoaded(true)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [audience])
  return { groups, calendars, loaded, reload }
}

function StudentAttendanceBody() {
  const { profile } = useAuth()
  const { groups, calendars, loaded, reload } = useGroupsAndCalendars('student')
  const [homerooms, setHomerooms] = useState<Homeroom[] | null>(null)

  useEffect(() => { fetchAllHomerooms().then(setHomerooms) }, [])

  if (!loaded || !homerooms || !profile) return <StudentRulesSkeleton />

  return (
    <div className="space-y-4 sm:space-y-5 animate-fade-in">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 items-stretch">
        <AttendanceGroupsPanel audience="student" groups={groups} homerooms={homerooms} viewerId={profile.id} onChanged={reload} />
        <HolidayCalendarsPanel audience="student" calendars={calendars} groups={groups} viewerId={profile.id} onChanged={reload} />
      </div>
      <p className="text-[12px] text-[#71717A] px-1">
        Teachers still open the register on a holiday, but it tells them the day is off. Groups follow homerooms, so a student moved to another class moves with it.
      </p>
    </div>
  )
}

function StaffAttendanceBody() {
  const { profile } = useAuth()

  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState<AttendanceConfig>({ late_cutoff: null, checkout_cutoff: null })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [timingError, setTimingError] = useState<string | null>(null)
  // When new school-wide cutoffs start: today or later, never a past day.
  // Empty means the preset, tomorrow.
  const [startFrom, setStartFrom] = useState('')
  const [history, setHistory] = useState<CutoffVersion[]>([])
  const clock = useSchoolClock()

  const [staff, setStaff] = useState<UserProfile[]>([])
  const [hideQuery, setHideQuery] = useState('')
  const [hideSaving, setHideSaving] = useState<string | null>(null)

  const [teams, setTeams] = useState<{ id: string; name: string }[]>([])
  const [trackedStaff, setTrackedStaff] = useState<UserProfile[]>([])
  const [timingRules, setTimingRules] = useState<DayTimingGroup[]>([])
  const [holidayRules, setHolidayRules] = useState<HolidayGroup[]>([])
  const [nonWorkingRules, setNonWorkingRules] = useState<NonWorkingDayGroup[]>([])

  const [editing, setEditing] = useState<Editing>(null)
  const [clearingKey, setClearingKey] = useState<string | null>(null)

  const staffGroups = useGroupsAndCalendars('staff')

  useEffect(() => {
    Promise.all([
      fetchAttendanceConfig(), fetchAllStaff(),
      fetchAllDayTimingRules(), fetchTeamsForDropdown(), fetchAllTrackedStaff(),
      fetchAllHolidayRules(), fetchAllNonWorkingDayRules(), fetchCutoffHistory(),
    ]).then(([cfg, s, rules, t, tracked, hol, nonWorking, hist]) => {
      setDraft(cfg); setStaff(s); setHistory(hist)
      setTimingRules(rules); setTeams(t); setTrackedStaff(tracked)
      setHolidayRules(hol); setNonWorkingRules(nonWorking)
      setLoaded(true)
    })
  }, [])

  async function handleSaveTiming() {
    setSaving(true)
    setTimingError(null)
    // From the start picked (tomorrow when left alone): the days before keep
    // the cutoffs they were scored with. A start of today re-scores today's punches.
    const from = startFrom || (clock.today ? defaultRuleStart(clock.today) : undefined)
    const result = await saveAttendanceConfig(draft, from)
    if (!result.ok) {
      setSaving(false)
      setTimingError(result.error ?? 'Could not save the timing. Try again.')
      return
    }
    await recomputePendingAttendance()
    setHistory(await fetchCutoffHistory())
    setSaving(false)
    setSaved(true); setTimeout(() => setSaved(false), 2500)
  }

  const reloadTiming = async () => {
    const [rules, hist] = await Promise.all([fetchAllDayTimingRules(), fetchCutoffHistory()])
    setTimingRules(rules); setHistory(hist)
  }
  const reloadHolidays = async () => setHolidayRules(await fetchAllHolidayRules())
  const reloadNonWorking = async () => setNonWorkingRules(await fetchAllNonWorkingDayRules())

  // Clearing any of the three changes how the days it covered are scored — they
  // fall back to the school-wide cutoffs, or become working days again — so the
  // statuses scored under it have to be re-derived.
  async function handleClear(kind: 'timing' | 'holiday' | 'nonworking', scope: DayTimingScope) {
    if (!profile) return
    const key = `${kind}:${scopeKey(scope)}`
    setClearingKey(key)
    const ok = kind === 'timing'
      // A weekly override ends from tomorrow (today stays as it was scored); a
      // one-date override, which is today or ahead, ends from today. The days
      // before keep it.
      ? (await saveDayTimings(scope, [], {
          from: scope.type === 'weekday' && clock.today ? defaultRuleStart(clock.today) : undefined,
        })).ok
      : await (kind === 'holiday' ? saveHolidays : saveNonWorkingDays)(scope, [], profile.id)
    if (ok) {
      await recomputePendingAttendance()
      await (kind === 'timing' ? reloadTiming() : kind === 'holiday' ? reloadHolidays() : reloadNonWorking())
    }
    setClearingKey(null)
  }

  async function handleToggleHidden(s: UserProfile) {
    setHideSaving(s.id)
    const next = !s.attendance_hidden
    const ok = await setStaffAttendanceVisibility(s.id, next)
    if (ok) setStaff(prev => prev.map(p => p.id === s.id ? { ...p, attendance_hidden: next } : p))
    setHideSaving(null)
  }

  const filteredHide = useMemo(() => {
    const q = hideQuery.trim().toLowerCase()
    const list = q ? staff.filter(s => s.full_name.toLowerCase().includes(q) || (s.email ?? '').toLowerCase().includes(q)) : staff
    return [...list].sort((a, b) => Number(!!b.attendance_hidden) - Number(!!a.attendance_hidden))
  }, [staff, hideQuery])
  const hiddenCount = staff.filter(s => s.attendance_hidden).length

  if (!loaded || !staffGroups.loaded || !clock.today) return <StaffRulesSkeleton />

  const today = clock.today
  const tomorrow = defaultRuleStart(today)
  // A one-date override for a day that has passed is history now, not a rule.
  const timingGroups = groupRulesByScope(timingRules.filter(r => r.scope_type === 'weekday' || (r.scope_date ?? '') >= today))
  const holidayGroups = groupRulesByScope(holidayRules)
  const nonWorkingGroups = groupRulesByScope(nonWorkingRules)
  const schoolNow = history.find(h => h.kind === 'school' && h.effective_from <= today && (!h.effective_to || h.effective_to >= today))
  const schoolNext = history.find(h => h.kind === 'school' && h.effective_from > today)
  const close = () => setEditing(null)

  return (
    <div className="space-y-4 sm:space-y-5 animate-fade-in">
      {/* One row across the full width: the timing every day is scored
          against, then the three kinds of exception to it, all one height. */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5 items-stretch">
        <Panel
          icon={Clock3}
          title="Timing"
          className="h-full"
          description={<>Checking in after the first is <strong className="font-semibold text-[#3F3F46]">Late</strong>; leaving before the second is a <strong className="font-semibold text-[#3F3F46]">Half day</strong>. The cutoff minute itself is on time.</>}
        >
          {/* One field per line: side by side, the labels wrap and the times crowd. */}
          <div className="space-y-3">
            <TimeField
              label="Late after"
              value={draft.late_cutoff}
              onChange={v => setDraft(d => ({ ...d, late_cutoff: v }))}
            />
            <TimeField
              label="Half day before"
              value={draft.checkout_cutoff}
              onChange={v => setDraft(d => ({ ...d, checkout_cutoff: v }))}
            />
            <div className="flex items-center gap-3">
              <p className="flex-1 min-w-0 text-[13px] font-semibold text-[#18181B] leading-tight">Starts</p>
              <input
                type="date" value={startFrom || tomorrow} min={today}
                onChange={e => setStartFrom(e.target.value && e.target.value >= today ? e.target.value : '')}
                aria-label="Starts"
                className={`${AX.field} !w-[8.5rem] flex-shrink-0 tabular-nums`}
              />
              <span className="w-8 flex-shrink-0" aria-hidden />
            </div>
            <div className="flex justify-end gap-1.5 pr-11" role="group" aria-label="Start presets">
              {[{ label: 'Today', value: today }, { label: 'Tomorrow', value: tomorrow }].map(opt => {
                const on = (startFrom || tomorrow) === opt.value
                return (
                  <button
                    key={opt.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setStartFrom(opt.value === tomorrow ? '' : opt.value)}
                    className={`h-7 px-2.5 rounded-md text-[12px] font-semibold transition ${on ? 'bg-[#27272A] text-white' : 'bg-[#F4F4F5] text-[#52525B] hover:bg-[#E4E4E7]'}`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
          <p className="mt-3 text-[11.5px] leading-snug text-[#71717A]">
            {schoolNow
              ? <>In force from {formatDay(schoolNow.effective_from)}{schoolNow.created_by_name ? <>, set by {schoolNow.created_by_name}</> : null}.</>
              : 'No school-wide cutoffs yet.'}
            {schoolNext && <> From {formatDay(schoolNext.effective_from)}: late after {hhmm(schoolNext.late_cutoff)}, half day before {hhmm(schoolNext.checkout_cutoff)}.</>}
            {' '}Days before the start keep the cutoffs they were scored with.
          </p>
          <GrowIn show={!!timingError}><p role="alert" className="mt-2 text-[12px] text-[#B91C1C]">{timingError}</p></GrowIn>
          <SaveButton saving={saving} saved={saved} label="Save timing" onClick={handleSaveTiming} className="mt-4 w-full" />
        </Panel>

        <RulePanel
          icon={Clock}
          title="Cutoff overrides"
          description="Different cutoffs for one date or a weekday, for everyone or chosen teams."
          addLabel="Add override"
          emptyIcon={Clock}
          emptyText="No overrides. Every day uses the timing above."
          groups={timingGroups.map(g => {
            const everyone = g.rows.find(r => r.is_default)
            const teamCount = g.rows.filter(r => !r.is_default).length
            const from = g.rows[0]?.effective_from
            const since = from && g.scope.type === 'weekday'
              ? (from > today ? ` · starts ${formatDay(from)}` : ` · from ${formatDay(from)}`)
              : ''
            return {
              key: g.key, scope: g.scope, label: g.label,
              detail: (everyone
                ? `Late after ${everyone.late_cutoff.slice(0, 5)}, half day before ${everyone.checkout_cutoff.slice(0, 5)}${teamCount ? ` · ${teamCount} team ${teamCount === 1 ? 'override' : 'overrides'}` : ''}`
                : `${teamCount} team ${teamCount === 1 ? 'override' : 'overrides'}`) + since,
            }
          })}
          dateIcon={Clock}
          clearingKey={clearingKey}
          kind="timing"
          onAdd={() => setEditing({ kind: 'timing', scope: null })}
          onEdit={scope => setEditing({ kind: 'timing', scope })}
          onClear={scope => handleClear('timing', scope)}
        />
        <RulePanel
          icon={CalendarOff}
          title="Holidays"
          description="Days off. Nobody covered is marked absent, and the day is still paid."
          addLabel="Add holiday"
          emptyIcon={CalendarOff}
          emptyText="No holidays declared."
          groups={holidayGroups.map(g => {
            const everyone = g.rows.find(r => r.is_default)
            const teamCount = g.rows.filter(r => !r.is_default).length
            return {
              key: g.key, scope: g.scope, label: g.label,
              detail: everyone ? everyone.name : `${teamCount} team ${teamCount === 1 ? 'holiday' : 'holidays'}`,
            }
          })}
          dateIcon={CalendarOff}
          clearingKey={clearingKey}
          kind="holiday"
          onAdd={() => setEditing({ kind: 'holiday', scope: null })}
          onEdit={scope => setEditing({ kind: 'holiday', scope })}
          onClear={scope => handleClear('holiday', scope)}
        />
        <RulePanel
          icon={Ban}
          title="Non-working days"
          description="Days that are neither worked nor paid. They lower the working-day count for payroll."
          addLabel="Add day"
          emptyIcon={Ban}
          emptyText="No non-working days declared."
          groups={nonWorkingGroups.map(g => {
            const everyone = g.rows.find(r => r.is_default)
            const teamCount = g.rows.filter(r => !r.is_default).length
            return {
              key: g.key, scope: g.scope, label: g.label,
              detail: everyone ? everyone.name : `${teamCount} team non-working ${teamCount === 1 ? 'day' : 'days'}`,
            }
          })}
          dateIcon={Ban}
          clearingKey={clearingKey}
          kind="nonworking"
          onAdd={() => setEditing({ kind: 'nonworking', scope: null })}
          onEdit={scope => setEditing({ kind: 'nonworking', scope })}
          onClear={scope => handleClear('nonworking', scope)}
        />
      </div>
      <p className="text-[12px] text-[#71717A] px-1">
        Who wins on a day: a team&apos;s rule over everyone&apos;s, then a date over a weekday, then the school-wide timing. A person in two teams with different cutoffs on the same day is a clash: the editor asks which applies.
      </p>

      {/* What each cutoff was and when, and which rules reach support staff. */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 sm:gap-5 items-stretch">
        <CutoffHistoryPanel history={history} today={today} />
        <SupportStaffRulesPanel />
      </div>

      {/* Groups, and the holiday calendars given to everyone or to groups. */}
      {profile && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 items-stretch">
          <AttendanceGroupsPanel
            audience="staff"
            groups={staffGroups.groups}
            staff={trackedStaff}
            teams={teams}
            viewerId={profile.id}
            onChanged={staffGroups.reload}
          />
          <HolidayCalendarsPanel
            audience="staff"
            calendars={staffGroups.calendars}
            groups={staffGroups.groups}
            viewerId={profile.id}
            onChanged={staffGroups.reload}
          />
        </div>
      )}

      {/* Who is tracked. */}
      <Panel
        icon={EyeOff}
        title="Who is tracked"
        description={<>Everyone, admins included, appears in attendance lists and counts. Switch on the people who shouldn&apos;t. <span className="tabular-nums">{hiddenCount}</span> hidden.</>}
      >
        <div className="sm:max-w-sm">
          <SearchField value={hideQuery} onChange={setHideQuery} placeholder="Search staff" />
        </div>
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5 max-h-[28rem] overflow-y-auto scroll-chain pr-0.5">
          {filteredHide.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3"><EmptyLine icon={Users}>No staff match your search.</EmptyLine></div>
          ) : filteredHide.map(s => (
            <div key={s.id} className={AX.row}>
              <div className="flex-1 min-w-0">
                <p className="text-[13.5px] font-medium text-[#18181B] truncate">{s.full_name}</p>
                <p className="text-[11.5px] text-[#71717A] truncate"><span className="capitalize">{s.role}</span> · {s.email}</p>
              </div>
              {s.attendance_hidden && <span className="text-[11px] font-semibold text-[#B8983C] flex-shrink-0">Hidden</span>}
              <Switch
                on={!!s.attendance_hidden}
                disabled={hideSaving === s.id}
                label={`Hide ${s.full_name} from attendance`}
                onChange={() => handleToggleHidden(s)}
              />
            </div>
          ))}
        </div>
      </Panel>

      {editing?.kind === 'timing' && profile && (
        <DayTimingModal
          initialDate={tomorrow}
          todayStr={today}
          initialScope={editing.scope ?? undefined}
          teams={teams}
          allStaff={trackedStaff}
          onClose={close}
          onSaved={() => { reloadTiming(); close() }}
        />
      )}
      {editing?.kind === 'holiday' && profile && (
        <HolidayModal
          initialDate={today}
          initialScope={editing.scope ?? undefined}
          viewerId={profile.id}
          teams={teams}
          allStaff={trackedStaff}
          onClose={close}
          onSaved={() => { reloadHolidays(); close() }}
        />
      )}
      {editing?.kind === 'nonworking' && profile && (
        <NonWorkingDayModal
          initialDate={today}
          initialScope={editing.scope ?? undefined}
          viewerId={profile.id}
          teams={teams}
          allStaff={trackedStaff}
          onClose={close}
          onSaved={() => { reloadNonWorking(); close() }}
        />
      )}
    </div>
  )
}

function TimeField({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <div className="flex items-center gap-3">
      <p className="flex-1 min-w-0 text-[13px] font-semibold text-[#18181B] leading-tight">{label}</p>
      <input
        type="time" value={value ?? ''} onChange={e => onChange(e.target.value || null)}
        aria-label={label}
        className={`${AX.field} !w-[8.5rem] flex-shrink-0 tabular-nums`}
      />
      {value ? (
        <button onClick={() => onChange(null)} aria-label={`Clear ${label}`} className={AX.icon}>
          <X size={14} />
        </button>
      ) : <span className="w-8 flex-shrink-0" aria-hidden />}
    </div>
  )
}

function RulePanel({
  icon, title, description, addLabel, emptyIcon, emptyText, groups, dateIcon: DateIcon, clearingKey, kind, onAdd, onEdit, onClear,
}: {
  icon: LucideIcon
  title: string
  description: string
  addLabel: string
  emptyIcon: LucideIcon
  emptyText: string
  groups: { key: string; scope: DayTimingScope; label: string; detail: string }[]
  dateIcon: LucideIcon
  clearingKey: string | null
  kind: string
  onAdd: () => void
  onEdit: (scope: DayTimingScope) => void
  onClear: (scope: DayTimingScope) => void
}) {
  return (
    <Panel
      icon={icon}
      title={title}
      className="h-full"
      description={description}
    >
      {groups.length === 0 ? (
        <EmptyLine icon={emptyIcon} fill>{emptyText}</EmptyLine>
      ) : (
        <ul className="flex-1 space-y-1.5 max-h-80 overflow-y-auto scroll-chain pr-0.5">
          {groups.map(g => {
            const clearing = clearingKey === `${kind}:${g.key}`
            return (
              <li key={g.key} className={`${AX.row} !items-start`}>
                <span className="mt-0.5 text-[#B8983C] flex-shrink-0">
                  {g.scope.type === 'weekday' ? <Repeat size={14} /> : <DateIcon size={14} />}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#18181B]">{g.label}</p>
                  <p className="text-[12px] text-[#71717A] leading-snug break-words">{g.detail}</p>
                </div>
                <div className="flex items-center -my-1 -mr-1.5">
                  <button onClick={() => onEdit(g.scope)} aria-label={`Edit ${g.label}`} className={AX.icon}>
                    <Pencil size={13} />
                  </button>
                  <button onClick={() => onClear(g.scope)} disabled={clearing} aria-label={`Remove ${g.label}`} className={AX.iconDanger}>
                    {clearing ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <button
        onClick={onAdd}
        className="mt-2 w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-[13px] font-semibold text-[#27272A] hover:bg-[#F5F5F5] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8983C]/60"
      >
        <Plus size={14} /> {addLabel}
      </button>
    </Panel>
  )
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : 'none')

function formatDay(d: string): string {
  return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function scopeName(v: CutoffVersion): string {
  if (v.kind === 'school') return 'School-wide'
  const when = v.scope_type === 'weekday' ? `Every ${WEEKDAY_NAMES[v.scope_weekday ?? 0]}` : formatDay(v.scope_date ?? '')
  return v.is_default ? `${when}, everyone` : `${when}, ${v.label}${v.staff_count != null ? ` (${v.staff_count})` : ''}`
}

/** Every version of every cutoff: what it was, from when to when, and who set it. */
function CutoffHistoryPanel({ history, today }: { history: CutoffVersion[]; today: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? history : history.slice(0, 8)
  return (
    <Panel
      icon={History}
      title="Cutoff history"
      className="h-full"
      description="Each change starts on its own date; the version before ends the day before. Past days keep the cutoff they were scored with."
    >
      {history.length === 0 ? (
        <EmptyLine icon={History} fill>No cutoffs set yet.</EmptyLine>
      ) : (
        <>
          <ul className="divide-y divide-[#F4F4F5] max-h-96 overflow-y-auto pr-0.5">
            {shown.map(v => {
              const current = v.effective_from <= today && (!v.effective_to || v.effective_to >= today)
              const upcoming = v.effective_from > today
              return (
                <li key={`${v.kind}-${v.id}`} className="py-2 flex items-start gap-3">
                  <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${current ? 'bg-emerald-500' : upcoming ? 'bg-[#B8983C]' : 'bg-[#D4D4D8]'}`} aria-hidden />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-semibold text-[#18181B] truncate">
                      {scopeName(v)}
                      <span className="font-normal text-[#52525B] tabular-nums"> · late after {hhmm(v.late_cutoff)}, half day before {hhmm(v.checkout_cutoff)}</span>
                    </p>
                    <p className="text-[11.5px] text-[#71717A]">
                      {upcoming ? 'Starts' : 'From'} {formatDay(v.effective_from)}
                      {v.effective_to ? <> to {formatDay(v.effective_to)}</> : null}
                      {v.created_by_name ? <>, set by {v.created_by_name}</> : null}
                      {' '}on {new Date(v.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </p>
                  </div>
                  <span className={`text-[11px] font-semibold flex-shrink-0 ${current ? 'text-emerald-700' : upcoming ? 'text-[#8A6D1F]' : 'text-[#A1A1AA]'}`}>
                    {current ? 'In force' : upcoming ? 'Upcoming' : 'Ended'}
                  </span>
                </li>
              )
            })}
          </ul>
          {history.length > 8 && (
            <button onClick={() => setAll(a => !a)} className="mt-2 w-full h-9 rounded-lg text-[13px] font-semibold text-[#27272A] hover:bg-[#F5F5F5] transition">
              {all ? 'Show fewer' : `Show all ${history.length}`}
            </button>
          )}
        </>
      )}
    </Panel>
  )
}

/**
 * Which of these rules reach support staff. They have no login, so they are in
 * no team or group, and only the rules for everyone can name them.
 */
function SupportStaffRulesPanel() {
  const rows: { on: boolean; text: string }[] = [
    { on: true, text: 'Holidays and non-working days for everyone: the day is off, and nobody is marked absent.' },
    { on: true, text: 'Holiday calendars given to everyone.' },
    { on: false, text: 'Holidays, non-working days and calendars for a team or group: support staff are in none.' },
    { on: false, text: 'Late and half-day cutoffs: an admin marks support staff by hand, choosing Late or Half day.' },
    { on: true, text: 'Reports: every document under Reports covers support staff.' },
  ]
  return (
    <Panel icon={HardHat} title="Support staff" className="h-full" description="What applies to the people without an app login.">
      <ul className="space-y-2">
        {rows.map(r => (
          <li key={r.text} className="flex items-start gap-2.5 text-[12.5px] leading-snug text-[#3F3F46]">
            <span className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${r.on ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F4F4F5] text-[#A1A1AA]'}`}>
              {r.on ? <Check size={11} /> : <Minus size={11} />}
            </span>
            <span><span className="sr-only">{r.on ? 'Applies: ' : 'Does not apply: '}</span>{r.text}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

const REPORT_CARDS: { kind: ReportKind; title: string; detail: string; icon: typeof AlarmClock }[] = [
  { kind: 'late', title: 'Late summary', detail: 'Every late arrival in a range, with how late each one was.', icon: AlarmClock },
  { kind: 'absence', title: 'Absence and irregular summary', detail: 'Absences, leave, half days and exceptions: totals per person, then day by day.', icon: UserX },
  { kind: 'time', title: 'Time tracking', detail: 'Check-in and check-out times for everyone on every day you pick.', icon: Timer },
]

/** The attendance documents, for school staff, support staff or both. */
function ReportsBody() {
  const clock = useSchoolClock()
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([])
  const [open, setOpen] = useState<ReportKind | null>(null)
  useEffect(() => { fetchTeamsForDropdown().then(setTeams) }, [])

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        {REPORT_CARDS.map(c => (
          <button
            key={c.kind}
            onClick={() => setOpen(c.kind)}
            disabled={!clock.today}
            className={`${AX.sheet} group text-left p-4 sm:p-5 flex items-start gap-3.5 hover:border-[#B8983C]/50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8983C]/60 disabled:opacity-60`}
          >
            <span className="w-10 h-10 rounded-lg bg-[#27272A] flex items-center justify-center flex-shrink-0">
              <c.icon size={18} className="text-[#B8983C]" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[14.5px] font-semibold text-[#18181B]">{c.title}</span>
              <span className="block mt-1 text-[12.5px] leading-snug text-[#71717A]">{c.detail}</span>
              <span className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-[#27272A]">
                Preview and download <ChevronRight size={13} className="group-hover:translate-x-0.5 transition" />
              </span>
            </span>
          </button>
        ))}
      </div>
      <p className="text-[12px] text-[#71717A] px-1">
        Each document covers school staff, support staff or both, up to 31 days, and opens as a preview first (PDF or spreadsheet). A team narrows it to that team&apos;s school staff.
      </p>
      {open && clock.today && (
        <ReportsModal onClose={() => setOpen(null)} todayStr={clock.today} teams={teams} initialKind={open} />
      )}
    </div>
  )
}

/**
 * QR attendance (attendance_qr_cards.sql, from EdZee 0093): the school's
 * switch and the cards. The QR has no page of its own: a small camera button
 * sits on the class register and the staff report, and this switch takes
 * every one of them away.
 */
function QrBody() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [schoolName, setSchoolName] = useState('')

  useEffect(() => {
    fetchQrEnabled().then(setEnabled)
    fetchBranding().then(b => setSchoolName(b.schoolName))
  }, [])

  async function toggle() {
    if (enabled === null) return
    const next = !enabled
    setSaving(true); setError(null)
    const res = await saveQrEnabled(next)
    setSaving(false)
    if (!res.success) { setError(res.error ?? 'Could not save'); return }
    setEnabled(next)
  }

  const places: { where: string; who: string; what: string }[] = [
    { where: 'Class register', who: 'Teachers, coordinators, the principal, admins', what: 'Present, late, half day or absent, for that class, today' },
    { where: 'Staff attendance report', who: 'Admins and the principal', what: 'Check in or out, or set the day; support staff too' },
  ]

  return (
    <div className="space-y-4 sm:space-y-5">
      <Panel
        icon={QrCode}
        title="QR attendance"
        description="A small camera button on the class register and the staff attendance report. A card shows who it is before anything is marked, or marks at once when the person scanning turns on Mark at once."
        // A switch-sized placeholder while the setting loads, so the switch
        // takes its place without moving the heading.
        action={enabled === null
          ? <span aria-label="Loading" className="block h-6 w-11 rounded-full bg-[#E4E4E7] animate-pulse" />
          : <Switch on={enabled} onChange={toggle} disabled={saving} label="QR attendance" />}
      >
        <p className={`text-[13px] font-semibold ${enabled === false ? 'text-[#71717A]' : 'text-[#18181B]'}`}>
          {enabled === null ? 'Loading…' : enabled ? 'On: the camera buttons show for whoever may scan.' : 'Off: every camera button is hidden and QR cards are refused.'}
        </p>
        <GrowIn show={!!error}><p role="alert" className="mt-1 text-[12.5px] text-red-700">{error}</p></GrowIn>
        <ul className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
          {places.map(p => (
            <li key={p.where} className={`rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2.5 ${enabled === false ? 'opacity-55' : ''}`}>
              <p className="text-[13px] font-semibold text-[#18181B]">{p.where}</p>
              <p className="text-[12px] text-[#52525B] mt-0.5">{p.what}</p>
              <p className="text-[11.5px] text-[#A1A1AA] mt-1">{p.who}</p>
            </li>
          ))}
        </ul>
        <p className={`${AX.hint} mt-3`}>
          Admins, principals, coordinators and teachers may scan; smart boards and students never. A staff check-in by QR is the person&apos;s own punch, with the cutoffs and the five-minute gap, and no location needed. Each person&apos;s own QR is in their Profile.
        </p>
      </Panel>

      <Panel icon={Printer} title="QR cards" description="Print cards for a class, the staff or the support staff. A lost card is replaced here, and the old one stops working at once.">
        <SmoothHeight className="print:!h-auto">
          <Suspense fallback={<QrCardSheetSkeleton />}>
            <div className="animate-fade-in"><QrCardSheet canReissue schoolName={schoolName} /></div>
          </Suspense>
        </SmoothHeight>
      </Panel>
    </div>
  )
}

/** The card sheet's picker row and its line of help, in grey, while its code loads. */
function QrCardSheetSkeleton() {
  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy="true">
      <div className="h-10 w-56 rounded-lg bg-[#F0F0F1] animate-pulse" />
      <div className="h-10 w-28 rounded-full bg-[#E4E4E7] animate-pulse" />
      <div className="basis-full h-[18px] flex items-center"><div className="h-3 w-3/4 rounded bg-[#F0F0F1] animate-pulse" /></div>
    </div>
  )
}
