'use client'

import React, { useState, useEffect, useCallback, Suspense } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import ProtectedLayout from '@/components/ProtectedLayout'
import SmartboardLayout from '@/components/SmartboardLayout'
import { useAuth } from '@/contexts/AuthContext'
import { motion, AnimatePresence } from 'framer-motion'
import {
  BookOpen,
  Users,
  Calendar,
  FileText,
  ClipboardList,
  MessageSquare,
  BarChart3,
  ChevronLeft,
  Lock,
  Camera,
  Pencil,
} from 'lucide-react'
import {
  fetchClassroomById,
  ClassroomWithDetails,
  describeClassroomMember,
  isClassroomClosed,
  uploadClassroomImage,
} from '@/lib/classrooms'
import { recordClassroomVisit } from '@/lib/classroomVisits'
import { safeSrc } from '@/lib/safeUrl'
import { hexToLuminance, sampleImageLuminance } from '@/lib/luminance'
import { pickClassroomPalette, classroomGradient, classroomLogoGradient } from '@/lib/classroomPalette'
import { getDisplayRole, isStaffRole, UserRole } from '@/lib/supabase'
import GroupedMemberList from '@/components/GroupedMemberList'
import Avatar from '@/components/Avatar'
import ModalShell from '@/components/ui/ModalShell'
import { SmoothHeight } from '@/components/ui/Grow'
import {
  Sk, SkeletonRegion, FolderListSkeleton, AssessmentListSkeleton, DiscussionSkeleton, AnalysisSkeleton,
} from '@/components/classrooms/ClassroomSkeletons'
import { WorkWeekCalendarSkeleton } from '@/components/calendar/WorkWeekCalendar'

type Tab = 'coursework' | 'homework' | 'assessments' | 'discussion' | 'analysis'

/** The viewer's role, for the skeleton a tab shows while its code downloads —
 *  next/dynamic's `loading` takes no props, but it renders in place, inside
 *  this provider. */
const SkeletonRoleContext = React.createContext<UserRole | null>(null)

/**
 * The placeholder for one tab, matching what that tab itself shows while its
 * data loads — so the classroom fetch, the tab's code download and the tab's
 * own fetch read as one continuous skeleton rather than three different ones.
 */
function TabSkeleton({ tab, role }: { tab: Tab; role: UserRole | null }) {
  const isStudent = role === 'student'
  switch (tab) {
    case 'coursework':
      return <FolderListSkeleton canManage={role != null && !isStudent} />
    case 'homework':
      return <WorkWeekCalendarSkeleton />
    case 'assessments':
      return (
        <AssessmentListSkeleton
          isStaff={role != null && ['teacher', 'coordinator', 'principal', 'admin'].includes(role)}
          isStudent={isStudent}
        />
      )
    case 'discussion':
      return <DiscussionSkeleton />
    case 'analysis':
      return <AnalysisSkeleton />
  }
}

/** next/dynamic `loading` for a tab: its skeleton, for the viewer's role. */
function tabLoading(tab: Tab) {
  function TabLoading() {
    return <TabSkeleton tab={tab} role={React.useContext(SkeletonRoleContext)} />
  }
  return TabLoading
}

const CourseWorkTab    = dynamic(() => import('@/components/classrooms/CourseWorkTab'),  { loading: tabLoading('coursework') })
const HomeworkTab      = dynamic(() => import('@/components/classrooms/HomeworkTab'),    { loading: tabLoading('homework') })
const AssessmentsTab   = dynamic(() => import('@/components/classrooms/AssessmentsTab'), { loading: tabLoading('assessments') })
const DiscussionTab    = dynamic(() => import('@/components/classrooms/DiscussionTab'),  { loading: tabLoading('discussion') })
const AnalysisTab      = dynamic(() => import('@/components/classrooms/AnalysisTab'),    { loading: tabLoading('analysis') })
const AIAssistantFloat = dynamic(() => import('@/components/classrooms/AIAssistantFloat'))

const TAB_META: Record<Tab, { icon: React.ReactNode; color: string; bg: string }> = {
  coursework:  { icon: <FileText size={15} />,     color: 'text-slate-700',  bg: 'bg-slate-100' },
  homework:    { icon: <BookOpen size={15} />,     color: 'text-slate-700',  bg: 'bg-slate-100' },
  assessments: { icon: <ClipboardList size={15} />, color: 'text-amber-600',  bg: 'bg-amber-50'  },
  discussion:  { icon: <MessageSquare size={15} />, color: 'text-teal-600',   bg: 'bg-teal-50'   },
  analysis:    { icon: <BarChart3 size={15} />,    color: 'text-emerald-600', bg: 'bg-emerald-50' },
}

const TAB_VALUES: Tab[] = ['coursework', 'homework', 'assessments', 'discussion', 'analysis']

type TabDef = { id: Tab; label: string; shortLabel: string }

const BASE_TABS: TabDef[] = [
  { id: 'coursework',  label: 'Content',     shortLabel: 'Content'    },
  { id: 'homework',    label: 'Calendar',    shortLabel: 'Calendar'   },
  // Shorter names on a phone: a fifth of a 360px screen has no room for the long ones.
  { id: 'assessments', label: 'Assessments', shortLabel: 'Marks'      },
  { id: 'discussion',  label: 'Discussion',  shortLabel: 'Chat'       },
]

/** Tabs — full-bleed flat strip with an icon chip + sliding underline,
 *  matching the Task Manager's mini nav bar. The bar itself spans the full
 *  browser width; only its contents align to the page's column. The labels
 *  never depend on the classroom, so the loading page draws it for real too. */
function ClassroomTabStrip({ tabs, activeTab, onSelect }: {
  tabs: TabDef[]
  activeTab: Tab
  onSelect?: (t: Tab) => void
}) {
  return (
    <div className="relative z-10 -mt-7 bg-white border-b border-slate-200 shadow-sm">
      <div className="max-w-7xl 2xl:max-w-[1600px] mx-auto px-1 sm:px-6 lg:px-8">
        <nav className="flex items-stretch gap-0.5 sm:gap-1" aria-label="Classroom sections">
          {tabs.map(tab => {
            const meta = TAB_META[tab.id]
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                onClick={onSelect ? () => onSelect(tab.id) : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative flex-1 min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-0.5 sm:px-6 py-2.5 sm:py-4 font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:bg-slate-50 ${
                  isActive ? 'text-slate-900' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                <span
                  className={`relative z-10 flex items-center justify-center w-7 h-7 rounded-xl transition-all duration-300 flex-shrink-0 ${
                    isActive
                      ? `${meta.bg} ${meta.color} shadow-sm scale-100`
                      : 'text-slate-500 group-hover:text-slate-700 group-hover:bg-slate-50 scale-95'
                  }`}
                >
                  {meta.icon}
                </span>
                {/* Phone labels are the short names, so none is cut off. */}
                <span className="relative z-10 leading-none sm:hidden text-[10px] whitespace-nowrap">{tab.shortLabel}</span>
                <span className="relative z-10 leading-none hidden sm:inline text-sm whitespace-nowrap">{tab.label}</span>
                {isActive && (
                  <motion.span
                    layoutId="classroom-active-tab"
                    className="absolute inset-x-1.5 sm:inset-x-3 bottom-0 h-[3px] rounded-full"
                    style={{ background: 'linear-gradient(to right, var(--page-gradient-from, #06b6d4), var(--page-gradient-to, #14b8a6))' }}
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  />
                )}
              </button>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

/**
 * The classroom page before the classroom arrives. The banner is painted in
 * the classroom's own gradient — it is hashed from the id in the URL, so it is
 * known before any fetch — with the logo bubble, title and meta line as
 * placeholders; the tab strip is the real one; and the content area holds the
 * active tab's own skeleton.
 */
function ClassroomPageSkeleton({ id, tabs, activeTab, onSelectTab, role, canEdit }: {
  id: string | undefined
  tabs: TabDef[]
  activeTab: Tab
  onSelectTab?: (t: Tab) => void
  role: UserRole | null
  canEdit: boolean
}) {
  const palette = id ? pickClassroomPalette(id) : null
  // Placeholder bars on the banner: translucent white, so they sit on any of
  // the palettes' gradients the way the real white title text does.
  const onBanner = '!bg-white/30'
  return (
    <SkeletonRegion label="Loading classroom…">
      <div
        className={`relative overflow-hidden ${palette ? '' : 'bg-slate-300'}`}
        style={palette ? { background: classroomGradient(palette) } : undefined}
      >
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top_left,rgba(255,255,255,0.18),transparent_60%)]" />
        <div className="relative max-w-7xl 2xl:max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-10 sm:pt-5 sm:pb-12">
          <div className="flex items-center gap-3 sm:gap-4">
            <div
              className="keep-round w-12 h-12 sm:w-14 sm:h-14 flex-shrink-0 rounded-full ring-2 ring-white/90 shadow-[0_10px_26px_-10px_rgba(15,23,42,0.5)]"
              style={palette ? { background: classroomLogoGradient(palette) } : undefined}
            />
            <div className="flex-1 min-w-0">
              {/* Title, then (from sm) the description, then the meta line —
                  each box one line of its real text tall. */}
              <div className="h-[25px] sm:h-8 flex items-center">
                <Sk className={`h-5 sm:h-6 w-48 sm:w-72 max-w-full !rounded-full ${onBanner}`} delay={60} />
              </div>
              <div className="hidden sm:flex h-[19.5px] mt-0.5 items-center">
                <Sk className={`h-2.5 w-80 max-w-full !rounded-full ${onBanner}`} delay={120} />
              </div>
              <div className="h-[18px] mt-1 flex items-center gap-3">
                <Sk className={`h-2.5 w-24 !rounded-full ${onBanner}`} delay={180} />
                <Sk className={`hidden sm:block h-2.5 w-40 !rounded-full ${onBanner}`} delay={240} />
              </div>
            </div>
            {canEdit && <div className="keep-round flex-shrink-0 self-start w-9 h-9 rounded-full bg-black/25" />}
          </div>
        </div>
      </div>

      <ClassroomTabStrip tabs={tabs} activeTab={activeTab} onSelect={onSelectTab} />

      <div className="relative z-10 max-w-7xl 2xl:max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 pt-4 pb-28 sm:pb-24">
        <TabSkeleton tab={activeTab} role={role} />
      </div>
    </SkeletonRegion>
  )
}

function formatDay(iso: string): string {
  return new Date(iso + (iso.length === 10 ? 'T12:00:00' : '')).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function ClassroomDetailPageContent() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, profile } = useAuth()

  const [classroom, setClassroom] = useState<ClassroomWithDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<Tab>('coursework')
  const [showMembersModal, setShowMembersModal] = useState(false)
  const [bannerLum, setBannerLum] = useState<number | null>(null)
  const [bannerReady, setBannerReady] = useState(false)

  const loadClassroom = useCallback(async () => {
    if (!id) return
    setLoading(true)
    const data = await fetchClassroomById(id)
    setClassroom(data)
    setLoading(false)
  }, [id])

  useEffect(() => {
    loadClassroom()
  }, [loadClassroom])

  useEffect(() => {
    if (id) recordClassroomVisit(id)
  }, [id])

  // Deep-link support, e.g. /classrooms/[id]?tab=assessments
  useEffect(() => {
    const t = searchParams.get('tab')
    if (t && (TAB_VALUES as string[]).includes(t)) setActiveTab(t as Tab)
  }, [searchParams])

  // Each classroom gets a stable, friendly gradient palette (hashed from its
  // id) instead of every classroom sharing one fixed purple/blue/cyan combo.
  const palette = classroom ? pickClassroomPalette(classroom.id) : null

  // Read the two fields the banner actually depends on, so the dependency list
  // is the real one rather than the whole classroom object (which changes
  // identity on every refetch and would re-run this for unrelated edits).
  const classroomId  = classroom?.id
  const classroomBanner = classroom?.banner_url

  const bannerSrc = safeSrc(classroomBanner)
  const logoSrc = safeSrc(classroom?.logo_url)

  useEffect(() => {
    if (!classroomId) return
    setBannerReady(false)
    if (bannerSrc) {
      sampleImageLuminance(bannerSrc, 0.6).then(setBannerLum)
    } else {
      const p = pickClassroomPalette(classroomId)
      setBannerLum((hexToLuminance(p.from) + hexToLuminance(p.to)) / 2)
    }
  }, [bannerSrc, classroomId])

  // The tab lives in the URL, so a reload or a shared link opens the same one.
  const selectTab = (t: Tab) => {
    setActiveTab(t)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', t)
    window.history.replaceState(window.history.state, '', url)
  }

  if (!user || !profile) return null

  const closed = classroom ? isClassroomClosed(classroom) : false
  const canEditClassroom = profile ? isStaffRole(profile.role) : false
  const isStudent = profile.role === 'student'
  // null or low luminance = dark background → white text
  const bannerOnDark = bannerLum === null || bannerLum < 0.4

  const handleImageUpload = async (kind: 'banner' | 'logo', file: File) => {
    if (!classroom) return
    const url = await uploadClassroomImage(classroom.id, file, kind)
    if (url) {
      setClassroom(prev => prev ? { ...prev, [`${kind}_url`]: url } : prev)
    }
  }

  const tabs: TabDef[] = [
    ...BASE_TABS,
    // Performance analysis: the whole class for staff; for a student, themself
    // against the class average (supabase-migrations/add_student_classroom_analysis.sql).
    ...(canEditClassroom || isStudent ? [{ id: 'analysis' as Tab, label: 'Analysis', shortLabel: 'Analysis' }] : []),
  ]

  // Smart boards open classrooms inside their own shell (permanent board nav),
  // everyone else inside the normal app layout.
  const isSmartboard = profile.role === 'smartboard'

  const inner = (
      // One soft-cornered look for every role. The square edges are kept for
      // the few surfaces that run the full width — the banner and the tab
      // strip — and for the marks sheet, where a grid sits flush.
      <div data-page-theme="academics">
      <SkeletonRoleContext.Provider value={profile.role}>

        {loading ? (
          <ClassroomPageSkeleton
            id={id}
            tabs={tabs}
            activeTab={activeTab}
            onSelectTab={selectTab}
            role={profile.role}
            canEdit={canEditClassroom}
          />
        ) : !classroom ? (
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6">
            <div className="glass-card rounded-3xl p-12 text-center">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-4">
                <BookOpen size={28} className="text-slate-300" />
              </div>
              <p className="text-slate-700 font-semibold">Classroom not found</p>
              <p className="text-sm text-slate-500 mt-1">You may not have access to this classroom.</p>
              <button
                onClick={() => router.back()}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 text-white text-sm font-semibold hover:bg-slate-700 active:scale-[0.97] transition-all"
              >
                <ChevronLeft size={15} /> Go back
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* ── Banner: a short strip, painted at once. The photo, if any,
                 fades in over the classroom's own gradient when it arrives. ── */}
            <div className="relative overflow-hidden" style={{ background: classroomGradient(palette!) }}>
              {bannerSrc && (
                <img
                  src={bannerSrc}
                  alt=""
                  decoding="async"
                  onLoad={() => setBannerReady(true)}
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${bannerReady ? 'opacity-100' : 'opacity-0'}`}
                />
              )}
              {/* Soft light from the top left, and a legibility wash over a photo */}
              <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top_left,rgba(255,255,255,0.18),transparent_60%)]" />
              {bannerSrc && (
                <div
                  className={`absolute inset-0 pointer-events-none ${
                    bannerOnDark
                      ? 'bg-gradient-to-t from-slate-950/55 via-slate-950/20 to-slate-950/25'
                      : 'bg-gradient-to-t from-white/65 via-white/20 to-white/30'
                  }`}
                />
              )}

              <div className="relative max-w-7xl 2xl:max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-10 sm:pt-5 sm:pb-12">
                <div className="flex items-center gap-3 sm:gap-4">
                  {/* Logo */}
                  <div className="relative group flex-shrink-0">
                    <div
                      className={`keep-round w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white font-bold text-lg sm:text-xl shadow-[0_10px_26px_-10px_rgba(15,23,42,0.5)] ring-2 ${bannerOnDark ? 'ring-white/90' : 'ring-white'} ${closed ? 'bg-slate-500' : ''} overflow-hidden`}
                      style={closed ? undefined : { background: classroomLogoGradient(palette!) }}
                    >
                      {logoSrc ? (
                        <img src={logoSrc} alt="" className="w-full h-full object-cover" />
                      ) : closed ? (
                        <Lock size={20} />
                      ) : (
                        <span className="text-white/95 drop-shadow-sm">{classroom.title.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    {canEditClassroom && !closed && (
                      <label
                        className="keep-round absolute inset-0 flex items-center justify-center bg-black/45 rounded-full opacity-0 group-hover:opacity-100 focus-within:opacity-100 cursor-pointer transition-opacity text-white"
                        title="Change logo"
                      >
                        <Camera size={16} />
                        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => {
                          const f = e.target.files?.[0]
                          if (f) handleImageUpload('logo', f)
                          e.target.value = ''
                        }} />
                      </label>
                    )}
                  </div>

                  {/* Title + meta — the title wraps; it is never cut short. */}
                  <div className="flex-1 min-w-0">
                    <h1
                      className={`font-display text-[1.25rem] sm:text-[1.6rem] font-bold leading-tight break-words ${bannerOnDark ? 'text-white' : 'text-slate-900'}`}
                      style={bannerOnDark ? { textShadow: '0 2px 12px rgba(0,0,0,0.4)' } : undefined}
                    >
                      {classroom.title}
                      {closed && (
                        <span className={`keep-round ml-2 align-middle inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-semibold ${bannerOnDark ? 'bg-white/20 text-white' : 'bg-white/75 text-slate-700'}`}>
                          <Lock size={10} /> Closed
                        </span>
                      )}
                    </h1>
                    {classroom.description && (
                      <p
                        className={`hidden sm:block text-[13px] mt-0.5 max-w-3xl break-words ${bannerOnDark ? 'text-white/85' : 'text-slate-700'}`}
                        style={bannerOnDark ? { textShadow: '0 1px 6px rgba(0,0,0,0.35)' } : undefined}
                      >
                        {classroom.description}
                      </p>
                    )}
                    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[12px] font-medium ${bannerOnDark ? 'text-white/90' : 'text-slate-700'}`}>
                      <button
                        onClick={() => setShowMembersModal(true)}
                        className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline"
                      >
                        <Users size={12} /> {classroom.student_count ?? 0} {classroom.student_count === 1 ? 'student' : 'students'}
                      </button>
                      {classroom.start_date && (
                        <span className="hidden sm:inline-flex items-center gap-1">
                          <Calendar size={12} />
                          {formatDay(classroom.start_date)}
                          {classroom.end_date && <> to {formatDay(classroom.end_date)}</>}
                        </span>
                      )}
                    </div>
                  </div>

                  {canEditClassroom && !closed && (
                    <label
                      className="keep-round flex-shrink-0 self-start w-9 h-9 rounded-full bg-black/25 hover:bg-black/40 flex items-center justify-center cursor-pointer transition-colors"
                      title="Change banner"
                    >
                      <Pencil size={14} className="text-white" />
                      <span className="sr-only">Change banner</span>
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => {
                        const f = e.target.files?.[0]
                        if (f) handleImageUpload('banner', f)
                        e.target.value = ''
                      }} />
                    </label>
                  )}
                </div>
              </div>
            </div>

            {/* ── Tabs ── */}
            <ClassroomTabStrip tabs={tabs} activeTab={activeTab} onSelect={selectTab} />

            {/* ── Content area ──
                Cards sit inset from the screen edge with soft corners at every
                width; the bottom padding keeps the floating assistant clear of
                the last card. */}
            <div className="relative z-10 max-w-7xl 2xl:max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8 pt-4 pb-28 sm:pb-24">
              {/* Closed notice */}
              {closed && (
                <div className="mb-3 px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-2xl text-[13px] text-amber-800 flex items-start gap-2">
                  <Lock size={14} className="mt-0.5 flex-shrink-0" />
                  This classroom has ended. You can read everything here but not change it.
                </div>
              )}

              {/* ── Tab Content ──
                  Eases from each tab's skeleton to its loaded height, and from
                  one tab's height to the next (design language, "grow"). */}
              <SmoothHeight>
              <motion.div
                key={activeTab}
                className="flow-root"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.15 }}
              >
                {activeTab === 'coursework' && (
                  <CourseWorkTab
                    classroomId={classroom.id}
                    userId={user.id}
                    userRole={profile.role}
                    classroom={classroom}
                  />
                )}
                {activeTab === 'homework' && (
                  <HomeworkTab
                    classroomId={classroom.id}
                    userId={user.id}
                    userRole={profile.role}
                    classroom={classroom}
                  />
                )}
                {activeTab === 'assessments' && (
                  <AssessmentsTab
                    classroomId={classroom.id}
                    userId={user.id}
                    userRole={profile.role}
                    classroom={classroom}
                  />
                )}
                {activeTab === 'discussion' && (
                  <DiscussionTab
                    classroomId={classroom.id}
                    userId={user.id}
                    userRole={profile.role}
                  />
                )}
                {activeTab === 'analysis' && (
                  <AnalysisTab
                    classroomId={classroom.id}
                    userId={user.id}
                    userRole={profile.role}
                    classroom={classroom}
                  />
                )}
              </motion.div>
              </SmoothHeight>
            </div>

            {/* ── AI Assistant floating button ── */}
            {/* On Discussion the compose bar is sticky at the bottom, so bump the
                button up by the compose-bar height so it floats above it. */}
            <AIAssistantFloat mobileBottomOffset={0} />

            {/* Members Modal */}
            <AnimatePresence>
              {showMembersModal && (
                <ModalShell
                  onClose={() => setShowMembersModal(false)}
                  title="Members"
                  subtitle={`${classroom.student_count ?? 0} ${classroom.student_count === 1 ? 'student' : 'students'} · ${classroom.members.length} ${classroom.members.length === 1 ? 'person' : 'people'} in all`}
                  icon={<Users size={16} />}
                  iconClassName="bg-cyan-100 text-cyan-600"
                  bodyClassName="!px-2 !py-2 space-y-0.5"
                >
                  {classroom.members.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-8">No members yet</p>
                  ) : (
                    <GroupedMemberList
                      members={classroom.members}
                      describe={describeClassroomMember}
                      keyOf={m => m.id}
                      headingClassName="px-2 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                      renderRow={member => (
                      <div className="flex items-center gap-3 py-2 px-2 rounded-2xl hover:bg-slate-50 active:bg-slate-100 transition-colors">
                        <Avatar avatarUrl={member.user?.avatar_url} name={member.user?.full_name} size={34} userId={member.user?.id} />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-slate-800 break-words">{member.user?.full_name || 'Unknown'}</p>
                          <p className="text-xs text-slate-500 break-all">
                            {member.roll_no && <span className="tabular-nums">Roll {member.roll_no} · </span>}
                            {member.user?.email}
                          </p>
                        </div>
                        <span className={`text-xs px-2.5 py-1 rounded-full font-semibold capitalize flex-shrink-0 ${
                          (member.user?.role ?? member.role) === 'student'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-indigo-50 text-indigo-700'
                        }`}>
                          {member.user ? getDisplayRole(member.user) : member.role}
                        </span>
                      </div>
                      )}
                    />
                  )}
                </ModalShell>
              )}
            </AnimatePresence>
          </>
        )}
      </SkeletonRoleContext.Provider>
      </div>
  )

  return isSmartboard
    ? <SmartboardLayout>{inner}</SmartboardLayout>
    : <ProtectedLayout>{inner}</ProtectedLayout>
}

/** Shown while the page's search params resolve — before the viewer's role is
 *  read, so it draws the four tabs everyone has and no staff controls. */
function ClassroomPageFallback() {
  const { id } = useParams<{ id: string }>()
  return (
    <ProtectedLayout>
      <div data-page-theme="academics">
        <ClassroomPageSkeleton id={id} tabs={BASE_TABS} activeTab="coursework" role={null} canEdit={false} />
      </div>
    </ProtectedLayout>
  )
}

export default function ClassroomDetailPage() {
  return (
    <Suspense fallback={<ClassroomPageFallback />}>
      <ClassroomDetailPageContent />
    </Suspense>
  )
}
