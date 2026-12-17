'use client'

import { guardBackdrop } from '@/lib/modalGuard'
import { useDiscardGuard } from '@/components/ui/DiscardPrompt'
import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { MIN_PASSWORD_LENGTH, generateTempPassword } from '@/lib/passwords'
import { motion, AnimatePresence } from 'framer-motion'
import ProtectedLayout from '@/components/ProtectedLayout'
import Avatar from '@/components/Avatar'
import PageBanner from '@/components/PageBanner'
import PageToolbar, { ListSentinel, ToolbarField, toolbarSelect, toolbarSelectWithIcon } from '@/components/PageToolbar'
import { SmoothHeight, GrowIn } from '@/components/ui/Grow'
import { useAuth } from '@/contexts/AuthContext'
import { useProfileCard } from '@/contexts/ProfileCardContext'
import type { AnnouncementBannerConfig } from '@/lib/pageConfig'
import {
  GraduationCap,
  X,
  Loader2,
  Check,
  Trash2,
  Plus,
  FileSpreadsheet,
  Ban,
  ShieldCheck,
  UserPlus,
  Pencil,
  KeyRound,
  Eye,
  EyeOff,
  Filter,
  ArrowUpDown,
  Download,
} from 'lucide-react'
import dynamic from 'next/dynamic'
const BulkImportModal = dynamic(() => import('@/components/BulkImportModal'))
const EditStudentDetailsModal = dynamic(() => import('@/components/certificates/EditStudentDetailsModal'))
import {
  ProfileWithTeams,
  fetchStudentPage,
  fetchStudentFacets,
  fetchStudentEmails,
  StudentFacets,
  createNewUser,
  deleteUser,
  toggleBan,
  setUserPassword,
  sendPasswordEmail,
  NewUserInput,
} from '@/lib/admin'
import { upsertStudentDetails } from '@/lib/studentDetails'
import { exportStudents } from '@/lib/profileExport'
import { GRADE_OPTIONS, gradeLabel } from '@/lib/grades'
import { useServerPagedList } from '@/hooks/useServerPagedList'
import useDebounce from '@/hooks/useDebounce'

const STUDENTS_BANNER_DEFAULT = {
  gradFrom: '#1D4ED8',
  gradTo: '#7C3AED',
  imageUrl: '',
}

// ── Filtering & sorting ──────────────────────────────────────────────────────

const GRADE_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: 'all', label: 'All Grades' },
  ...GRADE_OPTIONS.map(g => ({ value: String(g.value), label: g.label })),
]

type StatusFilter = 'all' | 'active' | 'inactive'
type SortKey = 'name_asc' | 'name_desc' | 'grade' | 'recent'

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'name_desc', label: 'Name (Z–A)' },
  { value: 'grade', label: 'Grade' },
  { value: 'recent', label: 'Recently Added' },
]

/** "12 Jan 2026" for a ban date, or null if there isn't one on file (banned before this was tracked). */
function formatBannedDate(iso?: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.025 } },
}
const itemVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1 },
}

/** The student table in grey while a page of it loads: the same sheet, the
 *  column-heading band and rows of the real height. */
function ProfileListSkeleton() {
  return (
    <div className="bg-white border border-[#E4E4E7] shadow-[0_1px_2px_rgba(24,24,27,.04),0_14px_30px_-24px_rgba(24,24,27,.35)] overflow-hidden" aria-busy="true" aria-label="Loading students">
      <div className="bg-[#27272A] pl-1 pr-3 py-1.5 hidden sm:flex items-center gap-3">
        <span className="h-[17px]" />
      </div>
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="flex items-stretch border-b border-[#F4F4F5] last:border-b-0">
          <div className="w-1 flex-shrink-0 bg-[#E4E4E7]" />
          <div className="flex items-center gap-3 flex-1 px-3 py-1.5 min-w-0">
            <span className="w-[26px] h-[26px] rounded-full bg-[#F0F0F1] animate-pulse flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="h-4 flex items-center"><div className="h-3 rounded bg-[#E4E4E7] animate-pulse" style={{ width: `${28 + ((i * 17) % 25)}%` }} /></div>
              <div className="hidden sm:flex h-3.5 items-center"><div className="h-2.5 w-40 rounded bg-[#F0F0F1] animate-pulse" /></div>
            </div>
            <span className="hidden sm:block w-24 flex-shrink-0"><span className="block h-3 w-10 rounded bg-[#F0F0F1] animate-pulse" /></span>
            <span className="w-36 h-[26px] flex-shrink-0" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function StudentProfileManagerPage() {
  const { user, profile } = useAuth()
  const isAdmin = profile?.role === 'admin'
  const { openProfileCard } = useProfileCard()

  const [searchQuery, setSearchQuery] = useState('')
  const [gradeFilter, setGradeFilter] = useState('all')
  const [sectionFilter, setSectionFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sortBy, setSortBy] = useState<SortKey>('name_asc')
  const [showBulkImport, setShowBulkImport] = useState(false)
  const [importEmails, setImportEmails] = useState<Set<string>>(new Set())
  const [preparingImport, setPreparingImport] = useState(false)
  const [exporting, setExporting] = useState(false)

  const [, setPageBannerCfg] = useState<AnnouncementBannerConfig>(STUDENTS_BANNER_DEFAULT)
  const [bannerEditing, setBannerEditing] = useState(false)

  const [showCreateModal, setShowCreateModal] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createSuccess, setCreateSuccess] = useState(false)
  const [createAutoConfirm, setCreateAutoConfirm] = useState(false)
  const [createAutoConfirmPassword, setCreateAutoConfirmPassword] = useState(generateTempPassword)
  // Fresh random password each time the form opens — never a shared default.
  useEffect(() => { if (showCreateModal) setCreateAutoConfirmPassword(generateTempPassword()) }, [showCreateModal])
  const [createdAutoConfirm, setCreatedAutoConfirm] = useState(false)
  const [createdEmail, setCreatedEmail] = useState('')
  // Set only when the invite email could not be sent: the link to hand over instead.
  const [createdInviteLink, setCreatedInviteLink] = useState('')
  // A success screen left open for its link mustn't greet the next opening.
  useEffect(() => { if (!showCreateModal) { setCreatedInviteLink(''); setCreateSuccess(false) } }, [showCreateModal])
  // Closing the add-student form asks first once something was typed, until it is saved.
  const guard = useDiscardGuard(() => setShowCreateModal(false), { open: showCreateModal, dirty: createSuccess ? false : undefined })

  const [createForm, setCreateForm] = useState({ email: '', full_name: '', grade: '', section: '' })
  const [createStudentFields, setCreateStudentFields] = useState({
    admission_no: '', roll_no: '', date_of_birth: '', father_name: '',
    mother_name: '', guardian_name: '', phone: '', nationality: '',
    mother_tongue: '', religion: '', category: '', caste: '',
    blood_group: '', date_of_admission: '', admission_class: '',
    address: '', aadhaar_no: '',
  })

  const [editingDetails, setEditingDetails] = useState<ProfileWithTeams | null>(null)

  // Set password
  const [setPwTarget, setSetPwTarget] = useState<ProfileWithTeams | null>(null)
  const [setPwValue, setSetPwValue] = useState('')
  const [showSetPw, setShowSetPw] = useState(false)
  const [setPwLoading, setSetPwLoading] = useState(false)
  const [setPwMsg, setSetPwMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [sendLinkLoading, setSendLinkLoading] = useState(false)

  // Search, filter, sort and paging all happen in Postgres. The roster is a
  // thousand students; what used to arrive was every column of every one of
  // them, in two round trips, before a single row was drawn.
  const debouncedSearch = useDebounce(searchQuery, 250)
  const query = useMemo(() => ({
    search: debouncedSearch,
    grade: gradeFilter,
    section: sectionFilter,
    status: statusFilter,
    sort: sortBy,
  }), [debouncedSearch, gradeFilter, sectionFilter, statusFilter, sortBy])

  const fetchPage = useCallback(
    (offset: number, limit: number) => fetchStudentPage(query, offset, limit),
    [query],
  )
  const list = useServerPagedList(fetchPage, {
    resetKey: `${query.search}|${query.grade}|${query.section}|${query.status}|${query.sort}`,
  })
  const { rows: visibleProfiles, total, loading } = list

  // Counts for the grade/section dropdowns. The browser no longer holds the
  // roster to tally, so one aggregate does it — over the search-matched set
  // only, so switching a filter never moves the number next to it.
  const [facets, setFacets] = useState<StudentFacets>({ gradeCounts: {}, sectionCounts: {}, sections: [] })
  const loadFacets = useCallback(() => {
    fetchStudentFacets(debouncedSearch).then(setFacets)
  }, [debouncedSearch])
  useEffect(loadFacets, [loadFacets])

  const { gradeCounts, sectionCounts, sections: sectionFilterOptions } = facets

  const loadProfiles = useCallback(async () => {
    await list.reload()
    loadFacets()
  }, [list.reload, loadFacets]) // eslint-disable-line react-hooks/exhaustive-deps

  /** The import preview marks emails that already exist — one column of the
   *  whole roster, so it is fetched when that modal opens, not before. */
  const openBulkImport = useCallback(async () => {
    setPreparingImport(true)
    setImportEmails(await fetchStudentEmails())
    setPreparingImport(false)
    setShowBulkImport(true)
  }, [])

  /** Every student the current search and filters match, in the import layout. */
  const handleExport = async () => {
    setExporting(true)
    try { await exportStudents(query) }
    catch (e) { alert('Export failed: ' + (e instanceof Error ? e.message : String(e))) }
    finally { setExporting(false) }
  }

  const filtersActive = gradeFilter !== 'all' || sectionFilter !== 'all' || statusFilter !== 'all'
  const clearFilters = () => { setGradeFilter('all'); setSectionFilter('all'); setStatusFilter('all') }

  const handleDeleteProfile = async (userId: string, name: string) => {
    if (!window.confirm(`Delete account for "${name}"? This cannot be undone.`)) return
    const result = await deleteUser(userId)
    if (result.success) { await loadProfiles() }
    else alert('Failed to delete: ' + result.error)
  }

  const handleToggleBan = async (userId: string, name: string, currentlyBanned: boolean) => {
    const msg = currentlyBanned
      ? `Restore access for "${name}"?`
      : `Ban "${name}"? They will immediately lose the ability to sign in.`
    if (!window.confirm(msg)) return
    const result = await toggleBan(userId, !currentlyBanned)
    if (result.success) { await loadProfiles() }
    else alert(`Failed: ` + result.error)
  }

  const handleCreateProfile = async () => {
    setCreateError(null)
    setCreateSuccess(false)
    if (!createForm.email || !createForm.full_name) { setCreateError('Email and full name are required'); return }
    if (!createForm.email.includes('@')) { setCreateError('Please enter a valid email address'); return }
    if (createAutoConfirm && createAutoConfirmPassword.length < MIN_PASSWORD_LENGTH) { setCreateError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`); return }
    setCreating(true)
    const input: NewUserInput = {
      email: createForm.email.trim(),
      full_name: createForm.full_name.trim(),
      role: 'student',
      grade: createForm.grade ? parseInt(createForm.grade) : undefined,
      section: createForm.section || undefined,
      autoConfirm: createAutoConfirm,
      password: createAutoConfirm ? createAutoConfirmPassword : undefined,
    }
    const result = await createNewUser(input)
    if (result.success) {
      if (result.userId) {
        const hasField = Object.values(createStudentFields).some(v => v.trim() !== '')
        if (hasField) {
          const patch: Record<string, string | null> = {}
          for (const [k, v] of Object.entries(createStudentFields)) patch[k] = v.trim() || null
          await upsertStudentDetails(result.userId, patch)
        }
      }
      setCreatedAutoConfirm(!!result.autoConfirm)
      const manualLink = !result.autoConfirm && !result.emailSent ? result.inviteLink ?? '' : ''
      setCreatedInviteLink(manualLink)
      setCreatedEmail(createForm.email.trim())
      setCreateSuccess(true)
      setCreateForm({ email: '', full_name: '', grade: '', section: '' })
      setCreateStudentFields({
        admission_no: '', roll_no: '', date_of_birth: '', father_name: '',
        mother_name: '', guardian_name: '', phone: '', nationality: '',
        mother_tongue: '', religion: '', category: '', caste: '',
        blood_group: '', date_of_admission: '', admission_class: '',
        address: '', aadhaar_no: '',
      })
      await loadProfiles()
      if (!manualLink) setTimeout(() => { setShowCreateModal(false); setCreateSuccess(false); setCreatedAutoConfirm(false); setCreatedEmail('') }, 3000)
    } else {
      setCreateError(result.error || 'Failed to create student')
    }
    setCreating(false)
  }

  const openSetPw = (p: ProfileWithTeams) => {
    setSetPwTarget(p)
    setSetPwValue('')
    setShowSetPw(false)
    setSetPwMsg(null)
  }

  const handleSendPasswordLink = async () => {
    if (!setPwTarget) return
    setSendLinkLoading(true)
    setSetPwMsg(null)
    const result = await sendPasswordEmail(setPwTarget.id)
    setSendLinkLoading(false)
    if (result.success) {
      setSetPwMsg({ type: 'success', text: `Password link emailed to ${result.email ?? setPwTarget.email}.` })
    } else {
      setSetPwMsg({ type: 'error', text: (result.error || 'Failed to send the email.') + (result.link ? ` Share this one-time link instead: ${result.link}` : '') })
    }
  }

  const handleSetPassword = async () => {
    if (!setPwTarget || setPwValue.trim().length < MIN_PASSWORD_LENGTH) return
    setSetPwLoading(true)
    setSetPwMsg(null)
    const result = await setUserPassword(setPwTarget.id, setPwValue.trim())
    setSetPwLoading(false)
    if (result.success) {
      setSetPwMsg({ type: 'success', text: 'Password updated successfully.' })
    } else {
      setSetPwMsg({ type: 'error', text: result.error || 'Failed to set password.' })
    }
  }

  if (!user || !profile) return null

  const inp = 'border border-[#D4D4D8] bg-white px-4 py-2.5 text-sm focus:outline-none focus:border-[#27272A] transition-colors w-full rounded-lg'
  const lbl = 'block text-[12.5px] font-medium text-[#52525B] mb-1.5'

  return (
    <ProtectedLayout adminOnly>
      <div data-page-theme="admin" style={{ minHeight: '100vh' }}>
        <PageBanner
          settingKey="student_profiles_banner"
          defaultBanner={STUDENTS_BANNER_DEFAULT}
          icon={<GraduationCap size={26} className="text-white" />}
          title="Student Profile Manager"
          subtitle="Create and manage student accounts"
          isAdmin={isAdmin}
          maxWidth="max-w-7xl"
          onBannerChange={setPageBannerCfg}
          onEditingChange={setBannerEditing}
          actions={
            <div className="flex items-center gap-2">
              <span className="text-sm text-white/70 hidden sm:block">{total} students</span>
              <button
                onClick={openBulkImport} disabled={preparingImport}
                className="hidden sm:flex items-center gap-2 h-10 px-4 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors text-sm font-semibold disabled:opacity-60"
              >
                {preparingImport ? <Loader2 size={15} className="animate-spin" /> : <FileSpreadsheet size={15} />} Import CSV
              </button>
              <button onClick={openBulkImport} disabled={preparingImport} className="sm:hidden w-10 h-10 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors flex items-center justify-center disabled:opacity-60" title="Import CSV">
                {preparingImport ? <Loader2 size={18} className="animate-spin" /> : <FileSpreadsheet size={18} />}
              </button>
              <button
                onClick={handleExport} disabled={exporting || total === 0}
                className="hidden sm:flex items-center gap-2 h-10 px-4 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors text-sm font-semibold disabled:opacity-60"
              >
                {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Export {total}
              </button>
              <button onClick={handleExport} disabled={exporting || total === 0} className="sm:hidden w-10 h-10 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors flex items-center justify-center disabled:opacity-60" title={`Export ${total} to Excel`}>
                {exporting ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />}
              </button>
              <button
                onClick={() => setShowCreateModal(true)}
                className="hidden sm:flex items-center gap-2 h-10 px-4 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors text-sm font-semibold"
              >
                <Plus size={15} /> Add Student
              </button>
              <button onClick={() => setShowCreateModal(true)} className="sm:hidden w-10 h-10 rounded-lg bg-white/95 hover:bg-white text-[#18181B] ring-1 ring-black/5 shadow-[0_6px_16px_-8px_rgba(24,24,27,.55)] transition-colors flex items-center justify-center">
                <Plus size={18} />
              </button>
            </div>
          }
        />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-10">
          <div style={{ opacity: bannerEditing ? 0.35 : 1, filter: bannerEditing ? 'blur(1.5px)' : 'none', pointerEvents: bannerEditing ? 'none' : 'auto', transition: 'opacity 0.3s ease, filter 0.3s ease' }}>

            <PageToolbar
              search={searchQuery}
              onSearchChange={setSearchQuery}
              searchPlaceholder="Search by name, email, grade or section…"
              onClearFilters={filtersActive ? clearFilters : undefined}
              summary={!loading ? `${visibleProfiles.length} of ${total} loaded` : undefined}
              controls={
                <>
                  <ToolbarField icon={<Filter size={10} />}>
                    <select value={gradeFilter} onChange={e => setGradeFilter(e.target.value)} className={toolbarSelectWithIcon}>
                      {GRADE_FILTER_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>
                          {o.label}{gradeCounts[o.value] ? ` (${gradeCounts[o.value]})` : o.value === 'all' ? '' : ' (0)'}
                        </option>
                      ))}
                    </select>
                  </ToolbarField>

                  <ToolbarField>
                    <select value={sectionFilter} onChange={e => setSectionFilter(e.target.value)} className={toolbarSelect}>
                      <option value="all">All Sections</option>
                      {sectionFilterOptions.map(sec => (
                        <option key={sec} value={sec}>Section {sec} ({sectionCounts[sec]})</option>
                      ))}
                    </select>
                  </ToolbarField>

                  <ToolbarField>
                    <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as StatusFilter)} className={toolbarSelect}>
                      <option value="all">All Statuses</option>
                      <option value="active">Active Only</option>
                      <option value="inactive">Banned Only</option>
                    </select>
                  </ToolbarField>

                  <ToolbarField icon={<ArrowUpDown size={10} />}>
                    <select value={sortBy} onChange={e => setSortBy(e.target.value as SortKey)} className={toolbarSelectWithIcon}>
                      {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </ToolbarField>
                </>
              }
            />

            {/* List — the table in grey first, then the real one fades in as
                the page eases to its height (design language, "grow"). */}
            <SmoothHeight>
            {loading ? (
              <ProfileListSkeleton />
            ) : total === 0 ? (
              <div className="bg-white border border-[#E4E4E7] shadow-[0_1px_2px_rgba(24,24,27,.04),0_14px_30px_-24px_rgba(24,24,27,.35)] p-12 text-center animate-fade-in">
                <GraduationCap size={36} className="text-[#D4D4D8] mx-auto mb-3" />
                <p className="text-sm font-semibold text-[#18181B] mb-1">No Students Found</p>
                <p className="text-sm text-[#71717A]">{searchQuery ? 'Try a different search term.' : 'No student profiles exist yet.'}</p>
              </div>
            ) : (
              <div className="bg-white border border-[#E4E4E7] shadow-[0_1px_2px_rgba(24,24,27,.04),0_14px_30px_-24px_rgba(24,24,27,.35)] overflow-hidden animate-fade-in">
                {/* Column headers */}
                <div className="bg-[#27272A] pl-1 pr-3 py-1.5 hidden sm:flex items-center gap-3">
                  <span className="w-9 flex-shrink-0" />
                  <span className="flex-1 text-[11.5px] font-semibold text-[#C9C9CF]">Name / Email</span>
                  <span className="w-24 text-[11.5px] font-semibold text-[#C9C9CF] flex-shrink-0">Grade</span>
                  <span className="w-36 text-[11.5px] font-semibold text-[#C9C9CF] text-right flex-shrink-0">Actions</span>
                </div>

                <motion.div variants={containerVariants} initial="hidden" animate="show">
                  {visibleProfiles.map(p => (
                    <motion.div key={p.id} variants={itemVariants}>
                      <div
                        className="flex items-stretch border-b border-[#F4F4F5] last:border-b-0 hover:bg-[#FAFAFA] transition-colors cursor-pointer group"
                        onClick={() => openProfileCard(p.id, p)}
                      >
                        <div className="w-1 flex-shrink-0 bg-blue-500" />
                        <div className="flex items-center gap-3 flex-1 px-3 py-1.5 min-w-0">
                          <div className="flex-shrink-0">
                            <Avatar avatarUrl={p.avatar_url} name={p.full_name} size={26} userId={p.id} profileSeed={p} />
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className={`truncate text-[13px] font-semibold leading-tight ${p.is_banned ? 'text-[#A1A1AA] line-through' : 'text-[#18181B]'}`}>{p.full_name || 'No Name'}</p>
                              {p.is_banned && (
                                <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-[#27272A] text-[#A1A1AA] rounded flex-shrink-0 flex items-center gap-1">
                                  <Ban size={8} /> Banned{formatBannedDate(p.banned_at) ? ` · ${formatBannedDate(p.banned_at)}` : ''}
                                </span>
                              )}
                            </div>
                            <p className="hidden truncate text-[11px] leading-tight text-[#71717A] sm:block">{p.email}</p>
                          </div>

                          {/* Grade */}
                          <span className="hidden sm:block text-xs text-[#71717A] w-24 flex-shrink-0">
                            {p.grade ? `${gradeLabel(p.grade)}${p.section ? `-${p.section}` : ''}` : '—'}
                          </span>

                          {/* Actions */}
                          <div className="flex items-center gap-0.5 w-36 justify-end flex-shrink-0">
                            {isAdmin && (
                              <>
                                <button onClick={e => { e.stopPropagation(); setEditingDetails(p) }} className="flex p-1.5 text-[#71717A] hover:text-[#B8983C] hover:bg-amber-50 rounded-lg transition-colors" title="Edit student details"><Pencil size={14} /></button>
                                <button onClick={e => { e.stopPropagation(); openSetPw(p) }} className="flex p-1.5 text-[#71717A] hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Set password"><KeyRound size={14} /></button>
                                {p.id !== user.id && (
                                  <button onClick={e => { e.stopPropagation(); handleToggleBan(p.id, p.full_name || p.email, !!p.is_banned) }} className={`flex p-1.5 rounded-lg transition-colors ${p.is_banned ? 'text-[#71717A] hover:text-emerald-600 hover:bg-emerald-50' : 'text-[#71717A] hover:text-amber-600 hover:bg-amber-50'}`} title={p.is_banned ? 'Restore' : 'Ban'}>
                                    {p.is_banned ? <ShieldCheck size={14} /> : <Ban size={14} />}
                                  </button>
                                )}
                                <button onClick={e => { e.stopPropagation(); handleDeleteProfile(p.id, p.full_name || p.email) }} className="flex p-1.5 text-[#71717A] hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors" title="Delete">
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>

                <ListSentinel
                  sentinelRef={list.sentinelRef} hasMore={list.hasMore} loadingMore={list.loadingMore}
                  shown={visibleProfiles.length} total={total} onLoadMore={list.loadMore} noun="students"
                />
              </div>
            )}
            </SmoothHeight>
          </div>

          {/* Create Student Modal */}
          <AnimatePresence>
            {showCreateModal && (
              <>
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={guardBackdrop(() => setShowCreateModal(false))} className="fixed inset-0 bg-black/60 z-40" />
                <motion.div initial={{ opacity: 0, scale: 0.97, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, y: 16 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }} className="fixed inset-0 z-50 flex items-center justify-center p-4">
                  <div className="bg-white shadow-2xl w-full max-w-xl flex flex-col max-h-[90vh] overflow-hidden" onClick={e => e.stopPropagation()} {...guard.trackEdits}>
                    <div className="bg-[#27272A] px-6 py-4 flex items-center justify-between flex-shrink-0">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-white/10 rounded-lg"><UserPlus size={18} className="text-white" /></div>
                        <h2 className="text-lg font-bold text-white">Add Student</h2>
                      </div>
                      <button onClick={guard.requestClose} aria-label="Close" className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg transition-colors"><X size={18} className="text-white" /></button>
                    </div>

                    <div className="p-6 overflow-y-auto flex-1" style={{ backgroundColor: '#FDFCF9' }}>
                      {createSuccess ? (
                        <div className="text-center py-8">
                          <div className="w-16 h-16 bg-[#27272A] rounded-2xl flex items-center justify-center mx-auto mb-4"><Check size={32} className="text-white" /></div>
                          <h3 className="font-bold text-lg text-[#18181B] mb-2">Student Created!</h3>
                          {createdAutoConfirm
                            ? <div className="space-y-1"><p className="text-sm text-[#71717A]">Account confirmed. Student can sign in immediately.</p><p className="text-xs text-[#71717A] mt-1">Password: <span className="font-mono font-semibold text-[#18181B]">{createAutoConfirmPassword}</span></p></div>
                            : (createdInviteLink
                              ? <div className="space-y-2 text-left"><p className="text-sm text-amber-700">Account created, but the setup email to {createdEmail} could not be sent. Share this one-time link with them:</p><textarea readOnly value={createdInviteLink} onFocus={e => e.currentTarget.select()} rows={3} className="w-full border border-[#D4D4D8] bg-[#F5F5F5] px-3 py-2 text-xs font-mono rounded-lg resize-none" /></div>
                              : <p className="text-sm text-[#71717A]">Password setup email sent to {createdEmail}</p>)
                          }
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {/* Grows into place (design language, "grow"); the
                              gap below it grows with it, cancelled while shut. */}
                          <GrowIn show={!!createError} className="-mb-4">
                            <div className="pb-4"><div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 text-sm rounded-lg">{createError}</div></div>
                          </GrowIn>

                          <div>
                            <label className={lbl}>Email Address *</label>
                            <input type="email" value={createForm.email} onChange={e => setCreateForm({ ...createForm, email: e.target.value })} className={inp} placeholder="student@example.com" disabled={creating} />
                          </div>
                          <div>
                            <label className={lbl}>Full Name *</label>
                            <input type="text" value={createForm.full_name} onChange={e => setCreateForm({ ...createForm, full_name: e.target.value })} className={inp} placeholder="Jane Doe" disabled={creating} />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className={lbl}>Grade</label>
                              <select value={createForm.grade} onChange={e => setCreateForm({ ...createForm, grade: e.target.value })} className={inp} disabled={creating}>
                                <option value="">Select…</option>
                                {GRADE_OPTIONS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className={lbl}>Section</label>
                              <select value={createForm.section} onChange={e => setCreateForm({ ...createForm, section: e.target.value })} className={inp} disabled={creating}>
                                <option value="">Select…</option>
                                {Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).map(s => <option key={s} value={s}>Section {s}</option>)}
                              </select>
                            </div>
                          </div>

                          {/* Student Details */}
                          <div className="border border-black/[.06] bg-white p-4 space-y-3 ">
                            <p className="text-[10px] font-bold uppercase tracking-widest text-[#525252]">Student Details <span className="font-normal normal-case text-[#A1A1AA]">(optional)</span></p>
                            <div className="grid grid-cols-2 gap-3">
                              {[
                                { key: 'admission_no', label: 'Admission No.', placeholder: 'ADM-2024-001' },
                                { key: 'roll_no', label: 'Roll No.', placeholder: '21' },
                                { key: 'date_of_birth', label: 'Date of Birth', type: 'date' },
                                { key: 'date_of_admission', label: 'Date of Admission', type: 'date' },
                                { key: 'admission_class', label: 'Admission Class', placeholder: 'Nursery / Grade 1…' },
                                { key: 'phone', label: 'Parent Phone', placeholder: '9876543210' },
                                { key: 'father_name', label: "Father's Name", placeholder: 'Full name' },
                                { key: 'mother_name', label: "Mother's Name", placeholder: 'Full name' },
                                { key: 'guardian_name', label: "Guardian's Name", placeholder: 'Full name (if applicable)' },
                                { key: 'mother_tongue', label: 'Mother Tongue', placeholder: 'Tamil / Hindi…' },
                                { key: 'nationality', label: 'Nationality', placeholder: 'Indian' },
                                { key: 'religion', label: 'Religion', placeholder: 'Hindu / Christian…' },
                              ].map(f => (
                                <div key={f.key}>
                                  <label className={lbl}>{f.label}</label>
                                  <input type={f.type ?? 'text'} value={createStudentFields[f.key as keyof typeof createStudentFields]} onChange={e => setCreateStudentFields(p => ({ ...p, [f.key]: e.target.value }))} className={inp} placeholder={f.placeholder} disabled={creating} />
                                </div>
                              ))}
                              <div>
                                <label className={lbl}>Category</label>
                                <select value={createStudentFields.category} onChange={e => setCreateStudentFields(p => ({ ...p, category: e.target.value }))} className={inp} disabled={creating}>
                                  <option value="">Select…</option>
                                  {['General', 'OBC', 'SC', 'ST', 'EWS'].map(c => <option key={c} value={c}>{c}</option>)}
                                </select>
                              </div>
                              <div>
                                <label className={lbl}>Caste</label>
                                <input type="text" value={createStudentFields.caste} onChange={e => setCreateStudentFields(p => ({ ...p, caste: e.target.value }))} className={inp} placeholder="Caste (if applicable)" disabled={creating} />
                              </div>
                              <div>
                                <label className={lbl}>Blood Group</label>
                                <select value={createStudentFields.blood_group} onChange={e => setCreateStudentFields(p => ({ ...p, blood_group: e.target.value }))} className={inp} disabled={creating}>
                                  <option value="">Select…</option>
                                  {['A+','A-','B+','B-','O+','O-','AB+','AB-'].map(bg => <option key={bg} value={bg}>{bg}</option>)}
                                </select>
                              </div>
                              <div>
                                <label className={lbl}>Aadhaar No.</label>
                                <input type="text" value={createStudentFields.aadhaar_no} onChange={e => setCreateStudentFields(p => ({ ...p, aadhaar_no: e.target.value }))} className={inp} placeholder="XXXX XXXX XXXX" disabled={creating} />
                              </div>
                            </div>
                            <div>
                              <label className={lbl}>Address</label>
                              <textarea value={createStudentFields.address} onChange={e => setCreateStudentFields(p => ({ ...p, address: e.target.value }))} className="border border-[#D4D4D8] bg-white px-4 py-2.5 text-sm focus:outline-none focus:border-[#27272A] transition-colors w-full rounded-lg" rows={2} placeholder="Full residential address" disabled={creating} />
                            </div>
                          </div>

                          {/* Auto-confirm */}
                          <div className="border border-black/[.06] bg-white p-3.5 space-y-3 ">
                            <label className="flex items-start gap-2.5 cursor-pointer">
                              <input type="checkbox" checked={createAutoConfirm} onChange={e => setCreateAutoConfirm(e.target.checked)} disabled={creating} className="mt-0.5 h-4 w-4 border-[#D4D4D8] accent-[#27272A]" />
                              <span className="text-sm">
                                <span className="font-semibold text-[#18181B]">Auto-confirm account</span>
                                <span className="block text-xs text-[#71717A] mt-0.5">Skip the invite email and set a password immediately.</span>
                              </span>
                            </label>
                            {createAutoConfirm ? (
                              <div className="pl-7">
                                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#525252] mb-1">Default password</label>
                                <input type="text" value={createAutoConfirmPassword} onChange={e => setCreateAutoConfirmPassword(e.target.value)} disabled={creating} className="w-full border border-[#D4D4D8] bg-[#F5F5F5] px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-[#27272A] transition-colors rounded-lg" />
                                <p className="text-[11px] text-[#A1A1AA] mt-1">Minimum {MIN_PASSWORD_LENGTH} characters.</p>
                              </div>
                            ) : (
                              <p className="pl-7 text-xs text-[#71717A]">A password setup email will be sent to the student&rsquo;s email address.</p>
                            )}
                          </div>

                          <div className="flex gap-3 pt-2">
                            <button onClick={() => setShowCreateModal(false)} className="flex-1 px-4 py-2.5 border border-[#D4D4D8] text-[#18181B] text-sm font-medium rounded-lg hover:bg-[#F4F4F5] transition-colors" disabled={creating}>Cancel</button>
                            <button onClick={handleCreateProfile} className="flex-1 px-4 py-2.5 bg-[#27272A] hover:bg-[#18181B] text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2" disabled={creating}>
                              {creating ? <><Loader2 size={16} className="animate-spin" /> Creating…</> : <><UserPlus size={16} /> Add Student</>}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  {guard.prompt}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {showBulkImport && (
        <BulkImportModal
          mode="student"
          existingEmails={importEmails}
          onClose={() => setShowBulkImport(false)}
          onDone={() => { loadProfiles() }}
        />
      )}

      {editingDetails && (
        <EditStudentDetailsModal
          studentId={editingDetails.id}
          studentName={editingDetails.full_name || editingDetails.email}
          studentGrade={editingDetails.grade}
          studentSection={editingDetails.section}
          studentDisplayRole={editingDetails.display_role}
          onClose={() => setEditingDetails(null)}
          onSaved={loadProfiles}
        />
      )}

      {/* Set Password Modal */}
      <AnimatePresence>
        {setPwTarget && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
            onClick={guardBackdrop(() => { if (!setPwLoading) setSetPwTarget(null) })}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-blue-100 rounded-xl flex-shrink-0">
                  <KeyRound size={18} className="text-blue-600" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-bold text-[#18181B]">Set Password</h2>
                  <p className="text-xs text-[#71717A] truncate">{setPwTarget.full_name || setPwTarget.email}</p>
                </div>
                {!setPwLoading && (
                  <button onClick={() => setSetPwTarget(null)} className="ml-auto p-1.5 text-[#71717A] hover:text-[#27272A] hover:bg-[#F4F4F5] rounded-lg flex-shrink-0">
                    <X size={16} />
                  </button>
                )}
              </div>

              <div className="space-y-3">
                <div className="relative">
                  <input
                    type={showSetPw ? 'text' : 'password'}
                    value={setPwValue}
                    onChange={e => setSetPwValue(e.target.value)}
                    placeholder={`New password (min ${MIN_PASSWORD_LENGTH} chars)`}
                    autoFocus
                    disabled={setPwLoading}
                    className="w-full border border-[#D4D4D8] bg-white pl-3 pr-10 py-2.5 text-sm focus:outline-none focus:border-[#27272A] transition-colors rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSetPw(s => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#27272A]"
                  >
                    {showSetPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {setPwMsg && (
                  <p className={`text-xs px-3 py-2 rounded-lg ${setPwMsg.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                    {setPwMsg.text}
                  </p>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setSetPwTarget(null)}
                    disabled={setPwLoading}
                    className="flex-1 h-10 px-4 rounded-lg text-sm font-semibold text-[#18181B] border border-[#D4D4D8] hover:border-[#A1A1AA] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSetPassword}
                    disabled={setPwLoading || setPwValue.trim().length < MIN_PASSWORD_LENGTH}
                    className="flex-1 h-10 px-4 text-sm font-semibold rounded-lg bg-[#27272A] hover:bg-[#18181B] border-b-2 border-[#B8983C] transition-colors disabled:opacity-50 text-white flex items-center justify-center gap-2"
                  >
                    {setPwLoading ? <><Loader2 size={14} className="animate-spin" /> Setting…</> : 'Set Password'}
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-1 text-[11px] uppercase tracking-widest text-[#A1A1AA]">
                  <span className="h-px flex-1 bg-[#E4E4E7]" />or<span className="h-px flex-1 bg-[#E4E4E7]" />
                </div>
                <button
                  onClick={handleSendPasswordLink}
                  disabled={setPwLoading || sendLinkLoading || !setPwTarget.email}
                  className="w-full h-10 px-4 rounded-lg border border-[#D4D4D8] text-[#18181B] text-sm font-semibold hover:border-[#A1A1AA] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {sendLinkLoading ? <><Loader2 size={14} className="animate-spin" /> Sending…</> : 'Email a password link'}
                </button>
                <p className="text-[11px] text-[#A1A1AA] text-center">They choose their own password from a one-time link sent to {setPwTarget.email || 'their email'}.</p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </ProtectedLayout>
  )
}
