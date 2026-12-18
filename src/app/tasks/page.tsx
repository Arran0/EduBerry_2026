'use client'

import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'next/navigation'
import ProtectedLayout from '@/components/ProtectedLayout'
import { useAuth } from '@/contexts/AuthContext'
import { canViewTeamAnalytics, UserProfile } from '@/lib/supabase'
import { fetchTeamMembers } from '@/lib/tasks'
import { useTaskNotifications } from '@/hooks/useTaskNotifications'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import BannerSlide, { BannerImage, BANNER_SLIDE_OUT, slide } from '@/components/BannerSlide'
import {
  CalendarDays,
  BarChart3,
  Users,
  FolderKanban,
  ClipboardList,
  Pencil,
  Check,
  X,
  Image as ImageIcon,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import WeeklyCalendar from '@/components/tasks/WeeklyCalendar'
import ShowOnHomeToggle from '@/components/ui/ShowOnHomeToggle'
import VerificationAlerts from '@/components/tasks/VerificationAlerts'
// Only the Weekly tab renders on load, so every other tab's component is split
// out of the initial bundle. The Team tab's prefetch helper is imported eagerly
// from its own module (see teamAnalyticsCache) so hovering the tab can warm the
// cache without pulling the component's code in first.
const TabLoading = () => <div className="flex justify-center py-16"><div className="spinner" /></div>
const loadTaskAnalytics = () => import('@/components/tasks/TaskAnalytics')
const loadProjectsList  = () => import('@/components/tasks/ProjectsList')
const loadTeamAnalytics = () => import('@/components/tasks/TeamAnalytics')
const TaskAnalytics = dynamic(loadTaskAnalytics, { loading: TabLoading })
const ProjectsList  = dynamic(loadProjectsList, { loading: TabLoading })
const TeamAnalytics = dynamic(loadTeamAnalytics, { loading: TabLoading })
import { prefetchTeamAnalytics } from '@/lib/teamAnalyticsCache'
import { fetchActiveProjectCount } from '@/lib/projects'
import {
  AnnouncementBannerConfig,
  TASK_BANNER_DEFAULT,
  BANNER_PRESETS,
  fetchTaskBannerConfig,
  peekTaskBannerConfig,
  saveTaskBannerConfig,
  uploadSiteAsset,
} from '@/lib/pageConfig'
import { hexToLuminance, sampleImageLuminance } from '@/lib/luminance'
import { BANNER_TEXTURE_URI, swatchBackground, isDarkLum } from '@/lib/bannerStyle'
import { getShowTaskCalendarOnHome, setShowTaskCalendarOnHome } from '@/lib/homeTaskCalendarVisibility'

// ── Tab definitions ───────────────────────────────────────────────────────────

type TabId = 'weekly' | 'analytics' | 'team' | 'projects'

interface Tab { id: TabId; label: string }

const TAB_META: Record<TabId, { icon: React.ReactNode; color: string; bg: string }> = {
  weekly:    { icon: <CalendarDays size={15} />, color: 'text-amber-600',  bg: 'bg-amber-50'   },
  analytics: { icon: <BarChart3 size={15} />,    color: 'text-blue-600',   bg: 'bg-blue-50'    },
  team:      { icon: <Users size={15} />,        color: 'text-green-600',  bg: 'bg-green-50'   },
  projects:  { icon: <FolderKanban size={15} />, color: 'text-purple-600', bg: 'bg-purple-50'  },
}

const tabs: Tab[] = [
  { id: 'weekly',    label: 'Weekly'    },
  { id: 'analytics', label: 'Analytics' },
  { id: 'team',      label: 'Team'      },
  { id: 'projects',  label: 'Projects'  },
]

// ── Main content (needs Suspense for useSearchParams) ─────────────────────────

function TasksPageContent() {
  const { user, profile } = useAuth()
  const searchParams = useSearchParams()

  const [activeTab,          setActiveTab]          = useState<TabId>('weekly')
  const [teamMembers,        setTeamMembers]        = useState<UserProfile[]>([])
  const [viewingUserId,      setViewingUserId]      = useState<string>('')
  const [activeProjectCount, setActiveProjectCount] = useState(0)
  // Drives jumping to an assignee's calendar and pointing at a specific task
  // from the "Awaiting Your Verification" buttons above the weekly calendar.
  const [focusRequest, setFocusRequest] = useState<{ date: string | null; taskId: string; nonce: number } | null>(null)
  const [verificationRefresh, setVerificationRefresh] = useState(0)
  const calendarWrapRef = useRef<HTMLDivElement>(null)

  // Banner config state
  // Painted from the settings cache on the first frame; the fetch corrects it.
  const [bannerCfg,     setBannerCfg]     = useState<AnnouncementBannerConfig>(() => peekTaskBannerConfig() ?? TASK_BANNER_DEFAULT)
  const [pendingCfg,    setPendingCfg]    = useState<AnnouncementBannerConfig>(bannerCfg)
  const [editingBanner, setEditingBanner] = useState(false)
  const [savingBanner,  setSavingBanner]  = useState(false)
  const [uploadingImg,  setUploadingImg]  = useState(false)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [bannerLum, setBannerLum] = useState(0)

  /* The banner greets, then makes way for the week: it is there, in place,
     when the page opens, holds still for a moment, then slides slowly up
     under the navbar with the page attached. The move is a compositor
     transform on the banner and page together; when it lands the banner is
     removed and the transform dropped in the same frame, so the page is laid
     out once. Kept while an admin edits it (Admin Space → Design edits it any
     time). */
  const reduceMotion = useReducedMotion()
  const bannerRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const [bannerHidden, setBannerHidden] = useState(false)
  const editingBannerRef = useRef(false)
  editingBannerRef.current = editingBanner
  useEffect(() => {
    let cancelled = false
    let anims: Animation[] = []
    const hold = window.setTimeout(() => {
      const banner = bannerRef.current
      const page = pageRef.current
      if (cancelled || !banner || !page || editingBannerRef.current) return
      const hide = () => {
        if (cancelled) return
        flushSync(() => setBannerHidden(true))
        anims.forEach(a => a.cancel())
      }
      if (reduceMotion) { hide(); return }
      anims = slide([page], 0, -banner.offsetHeight, BANNER_SLIDE_OUT, true)
      anims[0].onfinish = hide
    }, 700)
    return () => { cancelled = true; window.clearTimeout(hold); anims.forEach(a => a.cancel()) }
  }, [reduceMotion])

  const showTeamAnalytics  = profile ? canViewTeamAnalytics(profile.role) : false
  const canAssignToOthers  = profile ? ['coordinator', 'principal', 'admin'].includes(profile.role) : false
  const canCheck           = profile ? ['coordinator', 'principal', 'admin'].includes(profile.role) : false
  const isAdmin            = profile?.role === 'admin'

  // The other tabs' code, fetched once the page has settled, so opening one
  // shows its own skeleton at once instead of a spinner while it downloads.
  useEffect(() => {
    const t = window.setTimeout(() => { loadTaskAnalytics(); loadProjectsList(); loadTeamAnalytics() }, 1200)
    return () => window.clearTimeout(t)
  }, [])

  const { markAllRead } = useTaskNotifications(user?.id ?? null)
  useEffect(() => { markAllRead() }, [markAllRead])

  // Admin-only: the home-page task calendar card is hidden by default; this
  // lets them opt back in from here (mirrors the Classrooms-on-home toggle).
  const [showOnHome, setShowOnHomeState] = useState(false)
  useEffect(() => {
    if (user) setShowOnHomeState(getShowTaskCalendarOnHome(user.id))
  }, [user])
  const toggleShowOnHome = () => {
    if (!user) return
    const next = !showOnHome
    setShowOnHomeState(next)
    setShowTaskCalendarOnHome(user.id, next)
  }

  const visibleTabs = tabs.filter(tab => !(tab.id === 'team' && !showTeamAnalytics))

  // ── Load team members ──

  const loadTeamMembers = useCallback(async () => {
    if (!user || !profile) return
    if (!canAssignToOthers && profile.role !== 'teacher') return
    const members = await fetchTeamMembers(user.id, profile.role)
    setTeamMembers(members)
  }, [user, profile, canAssignToOthers])

  useEffect(() => { loadTeamMembers() }, [loadTeamMembers])

  // ── Load active project count for badge ──

  // Both this count and the Projects tab's Active/Closed split derive from
  // getProjectStatus in lib/projects, so the badge can't disagree with the list
  // it sits above.
  useEffect(() => {
    if (!user || !profile) return
    fetchActiveProjectCount(user.id, profile.role).then(setActiveProjectCount)
  }, [user, profile])

  // ── Load banner config ──

  useEffect(() => {
    window.scrollTo(0, 0)
    fetchTaskBannerConfig().then(cfg => {
      setBannerCfg(cfg)
      setPendingCfg(cfg)
    })
  }, [])

  // ── URL params ──

  const urlUserId = searchParams.get('user')
  const urlDate   = searchParams.get('date')

  useEffect(() => {
    if (!user) return
    setViewingUserId(
      urlUserId && canAssignToOthers && urlUserId !== user.id ? urlUserId : user.id
    )
  }, [user, urlUserId, canAssignToOthers])

  // Drop a pending verification jump once the user leaves the weekly tab so it
  // doesn't replay when they come back.
  useEffect(() => {
    if (activeTab !== 'weekly') setFocusRequest(null)
  }, [activeTab])

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    if (tabParam && ['weekly', 'analytics', 'team', 'projects'].includes(tabParam)) {
      setActiveTab(
        tabParam === 'team' && !showTeamAnalytics ? 'weekly' : (tabParam as TabId)
      )
    }
  }, [searchParams, showTeamAnalytics])

  // Banner luminance. Derived banner values + this effect must run on every
  // render, so they live above the early return below — otherwise hook order
  // changes once auth resolves (null → user) and React throws (#310).
  const activeCfg = editingBanner ? pendingCfg : bannerCfg
  const _imgUrl   = activeCfg.imageUrl  ?? ''
  const _gradFrom = activeCfg.gradFrom
  const _gradTo   = activeCfg.gradTo
  useEffect(() => {
    if (_imgUrl) {
      sampleImageLuminance(_imgUrl, 0.6).then(setBannerLum)
    } else {
      setBannerLum((hexToLuminance(_gradFrom) + hexToLuminance(_gradTo)) / 2)
    }
  }, [_imgUrl, _gradFrom, _gradTo])

  // Stable identity matters: this array is a prop of both WeeklyCalendar and
  // ProjectsList, and a fresh array on every render of this page would
  // re-trigger their effects. Sits above the early return for the same
  // hook-order reason as the banner values above.
  const allAssignees = useMemo<UserProfile[]>(
    () => (profile ? [profile, ...teamMembers] : []),
    [profile, teamMembers],
  )

  if (!user || !profile) return null

  // Jump to the assignee's calendar, pointing at the task awaiting verification.
  const handleNavigateToVerification = (assigneeId: string, dueDate: string | null, taskId: string) => {
    setActiveTab('weekly')
    setViewingUserId(assigneeId)
    setFocusRequest({ date: dueDate, taskId, nonce: Date.now() })
    // Scroll the calendar into view after a short delay to let React re-render first.
    // The div carries scroll-mt-20 to clear the sticky tab bar.
    setTimeout(() => {
      calendarWrapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 120)
  }

  // Browsing another calendar manually should drop any pending verification jump
  // so it doesn't re-fire on the next remount.
  const handleViewingUserChange = (uid: string) => {
    setFocusRequest(null)
    setViewingUserId(uid)
  }

  // ── Banner editor handlers ──

  const openEditor  = () => { setPendingCfg({ ...bannerCfg }); setEditingBanner(true) }
  const cancelEdit  = () => { setPendingCfg({ ...bannerCfg }); setEditingBanner(false) }
  const saveEdit    = async () => {
    setSavingBanner(true)
    await saveTaskBannerConfig(pendingCfg)
    setBannerCfg({ ...pendingCfg })
    setSavingBanner(false)
    setEditingBanner(false)
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingImg(true)
    const url = await uploadSiteAsset(file, 'task_banner')
    if (url) setPendingCfg(prev => ({ ...prev, imageUrl: url }))
    setUploadingImg(false)
    if (imageInputRef.current) imageInputRef.current.value = ''
  }

  // ── Banner styles ──

  const bannerOnDark = isDarkLum(bannerLum)

  const bannerBg: React.CSSProperties = activeCfg.imageUrl
    ? { backgroundImage: `linear-gradient(140deg, ${activeCfg.gradFrom} 0%, ${activeCfg.gradTo} 100%)` }
    : { backgroundImage: `${BANNER_TEXTURE_URI}, linear-gradient(140deg, ${activeCfg.gradFrom} 0%, ${activeCfg.gradTo} 100%)`, backgroundSize: '180px, auto', backgroundBlendMode: 'soft-light' }

  // ── Render ──

  return (
    <ProtectedLayout staffOnly>
      <div data-page-theme="tasks">
      <div ref={pageRef}>

        {/* ── Full-bleed banner ── */}
        {!bannerHidden && (
            <BannerSlide ref={bannerRef} slideIn={false}>
              <div className="relative overflow-hidden sheen sheen-animate" style={bannerBg}>
          {activeCfg.imageUrl && <BannerImage src={activeCfg.imageUrl} />}
          {/* Radial sheen */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.12),transparent_65%)] pointer-events-none" />
          {/* Decorative background icon */}
          <div className="absolute -bottom-6 -right-6 opacity-[0.06] pointer-events-none select-none">
            <ClipboardList size={180} className={bannerOnDark ? 'text-white' : 'text-slate-900'} />
          </div>
          {/* Bottom blur merge */}
          <div
            className="absolute bottom-0 left-0 right-0 h-16 pointer-events-none"
            style={{
              background: 'linear-gradient(to bottom, transparent, rgba(255,255,255,0.07))',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
              maskImage: 'linear-gradient(to bottom, transparent 0%, black 100%)',
              WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 100%)',
            }}
          />

          {/* Admin controls: edit pencil (the home-page toggle sits by the Calendar title) */}
          {isAdmin && !editingBanner && (
            <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
              <button
                onClick={openEditor}
                className="p-2 bg-black/30 hover:bg-black/50 backdrop-blur-sm rounded-lg border border-white/20 text-white transition-colors"
                title="Customise banner"
              >
                <Pencil size={14} />
              </button>
            </div>
          )}

          {/* Header row */}
          {/* Padding, chip size and type scale are kept in lockstep with the
              Academics banner (src/app/academics/page.tsx) so both pages open
              to the same banner height. */}
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-6">
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
              className="flex items-center gap-3"
            >
              <div
                className={`icon-chip w-[50px] h-[50px] flex-shrink-0 transition-colors duration-300 ${bannerOnDark ? 'bg-white/20 border border-white/25' : 'bg-white/75 border border-white/60'}`}
              >
                <ClipboardList size={26} className={`relative z-10 transition-colors duration-300 ${bannerOnDark ? 'text-white drop-shadow-sm' : 'text-slate-700'}`} />
              </div>
              <div className="min-w-0">
                <p
                  className={`eyebrow mb-1.5 ${bannerOnDark ? 'text-white/75' : 'text-slate-500'}`}
                  style={bannerOnDark ? { textShadow: '0 1px 3px rgba(0,0,0,0.45)' } : undefined}
                >
                  Plan, Track, Verify Your Team
                </p>
                <h1
                  className={`font-display text-[2rem] sm:text-[2.6rem] font-bold leading-[1.04] headline transition-colors duration-300 ${bannerOnDark ? 'text-white' : 'text-slate-900'}`}
                  style={bannerOnDark ? { textShadow: '0 2px 10px rgba(0,0,0,0.45)' } : undefined}
                >
                  Task Manager
                </h1>
              </div>
            </motion.div>
          </div>

          {/* ── Inline banner editor ── */}
          <AnimatePresence>
            {editingBanner && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden border-t border-white/20 bg-black/30 backdrop-blur-md"
              >
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                  <p className="text-white/70 text-[11px] font-semibold uppercase tracking-widest mb-3">
                    Banner Style
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {BANNER_PRESETS.map(p => {
                      const active = !pendingCfg.imageUrl &&
                        pendingCfg.gradFrom === p.from && pendingCfg.gradTo === p.to
                      return (
                        <button
                          key={p.label}
                          title={p.label}
                          onClick={() => setPendingCfg({ gradFrom: p.from, gradTo: p.to, imageUrl: '' })}
                          className={`w-8 h-8 rounded-full border-2 transition-all duration-150 flex-shrink-0 ${
                            active ? 'border-white scale-110 shadow-lg' : 'border-white/30 hover:border-white/70 hover:scale-105'
                          }`}
                          style={{ backgroundImage: swatchBackground(p.from, p.to), backgroundSize: '60px, auto', backgroundBlendMode: 'soft-light' }}
                        />
                      )
                    })}

                    {/* Task-specific amber preset (default) */}
                    {(() => {
                      const active = !pendingCfg.imageUrl &&
                        pendingCfg.gradFrom === TASK_BANNER_DEFAULT.gradFrom &&
                        pendingCfg.gradTo   === TASK_BANNER_DEFAULT.gradTo
                      return (
                        <button
                          title="Amber (default)"
                          onClick={() => setPendingCfg({ ...TASK_BANNER_DEFAULT, imageUrl: '' })}
                          className={`w-8 h-8 rounded-full border-2 transition-all duration-150 flex-shrink-0 ${
                            active ? 'border-white scale-110 shadow-lg' : 'border-white/30 hover:border-white/70 hover:scale-105'
                          }`}
                          style={{ backgroundImage: swatchBackground(TASK_BANNER_DEFAULT.gradFrom, TASK_BANNER_DEFAULT.gradTo), backgroundSize: '60px, auto', backgroundBlendMode: 'soft-light' }}
                        />
                      )
                    })()}

                    <div className="w-px h-6 bg-white/25 mx-1" />

                    <label
                      className={`flex items-center gap-1.5 px-3 py-1.5 bg-white/20 hover:bg-white/30 text-white text-xs font-semibold rounded-full border border-white/25 cursor-pointer transition-colors flex-shrink-0 ${uploadingImg ? 'opacity-60 pointer-events-none' : ''}`}
                    >
                      <ImageIcon size={13} />
                      {uploadingImg ? 'Uploading…' : 'Image'}
                      <input ref={imageInputRef} type="file" accept="image/*" className="sr-only" onChange={handleImageUpload} />
                    </label>

                    {pendingCfg.imageUrl && (
                      <button
                        onClick={() => setPendingCfg(prev => ({ ...prev, imageUrl: '' }))}
                        className="flex items-center gap-1 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white/70 hover:text-white text-xs font-medium rounded-full border border-white/15 transition-colors flex-shrink-0"
                      >
                        <X size={11} /> Remove image
                      </button>
                    )}

                    <div className="flex-1" />

                    <button onClick={cancelEdit} className="px-3 py-1.5 text-white/70 hover:text-white text-xs font-semibold rounded-full border border-white/20 hover:bg-white/10 transition-colors flex-shrink-0">
                      Cancel
                    </button>
                    <button
                      onClick={saveEdit}
                      disabled={savingBanner}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 text-xs font-bold rounded-full hover:bg-slate-50 transition-colors disabled:opacity-60 flex-shrink-0 shadow-md"
                    >
                      <Check size={12} />
                      {savingBanner ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
              </div>
            </BannerSlide>
        )}

        {/* Everything below the banner dims while the banner is being edited */}
        <div style={{ opacity: editingBanner ? 0.35 : 1, filter: editingBanner ? 'blur(1.5px)' : 'none', pointerEvents: editingBanner ? 'none' : 'auto', userSelect: editingBanner ? 'none' : 'auto', transition: 'opacity 0.25s ease, filter 0.25s ease' }}>
        {/* ── Full-width tab strip — attached to banner ── */}
        <div className="sticky top-0 z-10 bg-white/75 backdrop-blur-xl border-b border-slate-200/70 shadow-[0_1px_0_rgba(255,255,255,0.7),0_10px_30px_-20px_rgba(15,23,42,0.45)]">
          <div className="max-w-7xl mx-auto px-2 sm:px-6 lg:px-8">
            <div className="flex items-stretch gap-0.5 sm:gap-1">
              {visibleTabs.map(tab => {
                const isActive = activeTab === tab.id
                const meta = TAB_META[tab.id]
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    onMouseEnter={tab.id === 'team' && showTeamAnalytics
                      ? () => prefetchTeamAnalytics(user.id, profile.role)
                      : undefined}
                    onFocus={tab.id === 'team' && showTeamAnalytics
                      ? () => prefetchTeamAnalytics(user.id, profile.role)
                      : undefined}
                    className={`group relative flex-1 min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-6 py-2.5 sm:py-4 text-[11px] sm:text-sm font-semibold transition-colors duration-200 ${
                      isActive ? 'text-slate-800' : 'text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    <span
                      className={`relative z-10 flex items-center justify-center w-7 h-7 rounded-xl transition-all duration-300 ${
                        isActive
                          ? `${meta.bg} ${meta.color} shadow-sm scale-100`
                          : 'text-slate-400 group-hover:text-slate-600 group-hover:bg-slate-50 scale-95'
                      }`}
                    >
                      {meta.icon}
                    </span>
                    <span className="relative z-10 leading-none">{tab.label}</span>
                    {tab.id === 'projects' && activeProjectCount > 0 && (
                      <span className="absolute top-1.5 right-1/2 translate-x-4 sm:static sm:translate-x-0 z-10 inline-flex items-center justify-center min-w-[16px] h-4 px-1 text-[9px] font-bold bg-red-500 text-white rounded-full leading-none shadow-sm ring-2 ring-white">
                        {activeProjectCount > 9 ? '9+' : activeProjectCount}
                      </span>
                    )}
                    {isActive && (
                      <motion.span
                        layoutId="tasks-active-tab"
                        className="absolute inset-x-1.5 sm:inset-x-3 bottom-0 h-[3px] rounded-full"
                        style={{ background: 'linear-gradient(to right, var(--page-gradient-from, #f59e0b), var(--page-gradient-to, #f97316))' }}
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Tab content */}
        {/* Keyed by the tab only: switching the person above the calendar
            keeps it on screen (it dims until their week arrives) instead of
            remounting it, which blanked it back to its skeleton. */}
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
        >
          {/* The week is a grid of seven days by every period: on a wide
              screen it gets the whole width. The other tabs read as
              documents and keep the narrower measure. */}
          <div className={`${activeTab === 'weekly' ? 'max-w-[1880px]' : 'max-w-7xl'} mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5`}>
            {activeTab === 'weekly' && (
              <>
                {canCheck && (
                  <VerificationAlerts
                    userId={user.id}
                    refreshKey={verificationRefresh}
                    onNavigate={handleNavigateToVerification}
                  />
                )}
                <div ref={calendarWrapRef} className="scroll-mt-20">
                  <WeeklyCalendar
                    userId={user.id}
                    profile={profile}
                    canCheck={canCheck}
                    canAssignToOthers={canAssignToOthers}
                    availableAssignees={allAssignees}
                    viewingUserId={viewingUserId !== user.id ? viewingUserId : undefined}
                    initialDate={focusRequest?.date || urlDate || undefined}
                    focusTaskId={focusRequest?.taskId}
                    focusNonce={focusRequest?.nonce}
                    teamMembers={canAssignToOthers && teamMembers.length > 0 ? teamMembers : undefined}
                    currentUserId={user.id}
                    currentUserName={profile.full_name}
                    onViewingUserChange={handleViewingUserChange}
                    onTaskActivity={() => setVerificationRefresh(v => v + 1)}
                    titleAction={isAdmin
                      ? <ShowOnHomeToggle shown={showOnHome} onToggle={toggleShowOnHome} what="the task calendar" />
                      : undefined}
                  />
                </div>
              </>
            )}
            {activeTab === 'analytics' && (
              <TaskAnalytics
                userId={user.id}
                viewingUserId={viewingUserId !== user.id ? viewingUserId : undefined}
                teamMembers={canAssignToOthers && teamMembers.length > 0 ? teamMembers : undefined}
                currentUserId={user.id}
                currentUserName={profile.full_name}
                onViewingUserChange={setViewingUserId}
                onNewTask={() => setActiveTab('weekly')}
              />
            )}
            {activeTab === 'team' && showTeamAnalytics && (
              <TeamAnalytics
                userId={user.id}
                userRole={profile.role}
                isTeacher={profile.role === 'teacher'}
              />
            )}
            {activeTab === 'projects' && (
              <ProjectsList
                userId={user.id}
                userRole={profile.role}
                canEdit={canAssignToOthers}
                canCheck={canCheck}
                availableAssignees={allAssignees}
              />
            )}
          </div>
        </motion.div>
        </div>

      </div>
      </div>
    </ProtectedLayout>
  )
}

// ── Export (Suspense boundary for useSearchParams) ────────────────────────────

export default function TasksPage() {
  return (
    <Suspense fallback={
      <ProtectedLayout staffOnly>
        <div className="flex items-center justify-center min-h-[400px]">
          <div className="spinner" />
        </div>
      </ProtectedLayout>
    }>
      <TasksPageContent />
    </Suspense>
  )
}
