'use client'

import React, { useState, useEffect, useCallback } from 'react'
import dynamic from 'next/dynamic'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Users,
  ListOrdered,
  Calendar as CalendarIcon,
  FolderKanban,
  AlertTriangle,
  CheckCircle2,
  Search,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import Avatar from '@/components/Avatar'
import { IconChip, Btn, shortDate } from './ui'
import { SmoothHeight, SkeletonSized } from '@/components/ui/Grow'

// Both popups load the first time they open.
const ProjectCard = dynamic(() => import('./ProjectCard'))
const NewProjectForm = dynamic(() => import('./NewProjectForm'))
import {
  ProjectStatus,
  ProjectWithDetails,
  fetchProjectsForUser,
  getProjectStatus,
} from '@/lib/projects'
import {
  STATUS_DOT_COLORS,
  TaskStatus,
} from '@/lib/tasks'
import { UserProfile, UserRole } from '@/lib/supabase'

interface ProjectsListProps {
  userId: string
  userRole: UserRole
  canEdit: boolean
  canCheck: boolean
  availableAssignees: UserProfile[]
}

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.06 },
  },
}

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0 },
}

const ACTIVE_PAGE_SIZE = 10
const CLOSED_PAGE_SIZE = 5

const PROJECT_BAR_COLORS = [
  'bg-amber-400',
  'bg-teal-400',
  'bg-purple-400',
  'bg-rose-400',
  'bg-sky-400',
  'bg-orange-400',
  'bg-emerald-400',
  'bg-fuchsia-400',
]

function getProjectColor(index: number): string {
  return PROJECT_BAR_COLORS[index % PROJECT_BAR_COLORS.length]
}

/** The list while it loads: project rows and the calendar's head at their real
 *  sizes, so the loaded list grows from it with no jump. */
function ProjectsSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true">
      <span className="sr-only">Loading projects…</span>
      <div className="tk-card divide-y divide-amber-900/[0.06] overflow-hidden">
        {[0, 1, 2].map(i => (
          <div key={i} className="px-3.5 py-3 flex items-start gap-4">
            <div className="flex-1 min-w-0">
              <div className="h-4 bg-slate-200 rounded-md mb-1.5" style={{ width: `${50 + (i * 17) % 30}%` }} />
              <div className="h-3 bg-slate-100 rounded-md w-48 max-w-full" />
              <div className="mt-2 h-1.5 bg-slate-100 rounded-full" />
            </div>
            <div className="flex -space-x-2 flex-shrink-0">
              <div className="w-8 h-8 rounded-full bg-slate-200 border-2 border-white" />
              <div className="w-8 h-8 rounded-full bg-slate-200 border-2 border-white" />
            </div>
          </div>
        ))}
      </div>
      <div className="pt-1">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="h-5 w-36 bg-slate-200 rounded-md" />
          <div className="h-9 w-44 bg-slate-100 rounded-full" />
        </div>
        <div className="tk-card h-[110px]" />
      </div>
    </div>
  )
}

export default function ProjectsList({
  userId,
  userRole,
  canEdit,
  canCheck,
  availableAssignees,
}: ProjectsListProps) {
  const [projects, setProjects] = useState<ProjectWithDetails[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedProject, setSelectedProject] = useState<ProjectWithDetails | null>(null)
  const [showNewProject, setShowNewProject] = useState(false)
  const [calendarMonth, setCalendarMonth] = useState(() => new Date())
  const [showClosedProjects, setShowClosedProjects] = useState(false)
  const [closedSearch, setClosedSearch] = useState('')
  const [activeVisibleCount, setActiveVisibleCount] = useState(ACTIVE_PAGE_SIZE)
  const [closedVisibleCount, setClosedVisibleCount] = useState(CLOSED_PAGE_SIZE)

  // Only the first load shows the spinner; a reload after an edit swaps the
  // data in place.
  const loadProjects = useCallback(async () => {
    const data = await fetchProjectsForUser(userId, userRole)
    setProjects(data)
    setLoading(false)
  }, [userId, userRole])

  useEffect(() => { loadProjects() }, [loadProjects])

  const handleProjectUpdated = async () => {
    await loadProjects()
  }

  useEffect(() => {
    if (selectedProject) {
      const updated = projects.find(p => p.id === selectedProject.id)
      if (updated) {
        setSelectedProject(updated)
      } else {
        setSelectedProject(null)
      }
    }
  }, [projects]) // eslint-disable-line react-hooks/exhaustive-deps

  // Separate active and completed projects
  const activeProjects: (ProjectWithDetails & { _status: ProjectStatus })[] = []
  const completedProjects: (ProjectWithDetails & { _status: ProjectStatus })[] = []

  projects.forEach(p => {
    const status = getProjectStatus(p.end_date, p.subtasks)
    if (status.isCompleted || status.isCompletedAfterDue) {
      completedProjects.push({ ...p, _status: status })
    } else {
      activeProjects.push({ ...p, _status: status })
    }
  })

  // Sort active: overdue first, then by end_date
  activeProjects.sort((a, b) => {
    if (a._status.isOverdue && !b._status.isOverdue) return -1
    if (!a._status.isOverdue && b._status.isOverdue) return 1
    return 0
  })

  // Filter completed projects by search; otherwise page in CLOSED_PAGE_SIZE at a time
  const searchedClosed = closedSearch.trim()
    ? completedProjects.filter(p =>
        p.title.toLowerCase().includes(closedSearch.toLowerCase()) ||
        (p.description || '').toLowerCase().includes(closedSearch.toLowerCase())
      )
    : completedProjects
  const filteredClosed = closedSearch.trim() ? searchedClosed : searchedClosed.slice(0, closedVisibleCount)
  const visibleActive = activeProjects.slice(0, activeVisibleCount)

  // ============================================
  // Monthly Calendar helpers
  // ============================================

  const calYear = calendarMonth.getFullYear()
  const calMonth = calendarMonth.getMonth()
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
  const monthLabel = calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

  const goToPrevMonth = () => setCalendarMonth(new Date(calYear, calMonth - 1, 1))
  const goToNextMonth = () => setCalendarMonth(new Date(calYear, calMonth + 1, 1))

  const monthStart = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-01`
  const monthEnd = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`

  const calendarProjects = projects.filter(p => {
    if (!p.start_date && !p.end_date) return false
    const pStart = p.start_date || p.end_date!
    const pEnd = p.end_date || p.start_date!
    return pStart <= monthEnd && pEnd >= monthStart
  })

  const getDayNumber = (dateStr: string): number => parseInt(dateStr.split('-')[2], 10)
  const isDateInMonth = (dateStr: string): boolean => dateStr >= monthStart && dateStr <= monthEnd
  const todayStr = new Date().toISOString().split('T')[0]

  const renderProjectCard = (project: ProjectWithDetails & { _status: ProjectStatus }) => {
    const countable = project.subtasks.filter(s => s.status !== 'dismissed')
    const total = countable.length
    const done = countable.filter(s => s.status === 'done' || s.status === 'checked').length
    const progress = total > 0 ? Math.round((done / total) * 100) : 0
    const isDimmed = project._status.isCompleted || project._status.isCompletedAfterDue

    return (
      <motion.div
        key={project.id}
        variants={itemVariants}
        className={`px-3.5 py-3 cursor-pointer hover:bg-amber-50/50 transition-colors ${
          project._status.isOverdue ? 'border-l-4 border-l-red-400' : ''
        } ${project._status.isCompletedAfterDue ? 'border-l-4 border-l-orange-400' : ''} ${isDimmed ? 'opacity-70' : ''}`}
        onClick={() => setSelectedProject(project)}
      >
        <div className="flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
              <h3 className={`text-[14px] font-semibold leading-snug break-words min-w-0 ${
                isDimmed ? 'line-through text-slate-400' : 'text-slate-800'
              }`}>
                {project.title}
              </h3>
              {project.sequential_mode && (
                <span className="text-[11px] px-2 py-0.5 bg-purple-50 border border-purple-100 text-purple-700 rounded-full font-semibold flex items-center gap-1 flex-shrink-0">
                  <ListOrdered size={10} /> Sequential
                </span>
              )}
              {project._status.isOverdue && (
                <span className="text-[11px] px-2 py-0.5 bg-red-50 border border-red-100 text-red-700 rounded-full font-semibold flex items-center gap-1 flex-shrink-0">
                  <AlertTriangle size={10} /> Overdue
                </span>
              )}
              {project._status.isCompleted && (
                <span className="text-[11px] px-2 py-0.5 bg-emerald-50 border border-emerald-100 text-emerald-700 rounded-full font-semibold flex items-center gap-1 flex-shrink-0">
                  <CheckCircle2 size={10} /> Done
                </span>
              )}
              {project._status.isCompletedAfterDue && (
                <span className="text-[11px] px-2 py-0.5 bg-orange-50 border border-orange-100 text-orange-700 rounded-full font-semibold flex items-center gap-1 flex-shrink-0">
                  <AlertTriangle size={10} /> Completed after due
                </span>
              )}
            </div>

            {project.description && (
              <p className="text-[12.5px] text-slate-500 leading-snug break-words mb-1">{project.description}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-slate-500">
              {(project.start_date || project.end_date) && (
                <span className="flex items-center gap-1">
                  <CalendarIcon size={11} />
                  {project.start_date ? shortDate(project.start_date) : '?'} – {project.end_date ? shortDate(project.end_date) : '?'}
                </span>
              )}
              <span className="flex items-center gap-1">
                <Users size={11} />
                {project.members.length} member{project.members.length !== 1 ? 's' : ''}
              </span>
              <span className={`font-medium ${project._status.color}`}>
                {project._status.label}
              </span>
            </div>

            {total > 0 && (
              <div className="mt-2 flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-amber-900/[0.07] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-full transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums flex-shrink-0">{done}/{total}</span>
              </div>
            )}
          </div>

          <div className="flex -space-x-2 flex-shrink-0">
            {project.members.slice(0, 4).map(m => (
              <div key={m.id} className="rounded-full border-2 border-white" title={m.user?.full_name || 'Unknown'}>
                <Avatar avatarUrl={m.user?.avatar_url} name={m.user?.full_name} size={28} userId={m.user?.id} />
              </div>
            ))}
            {project.members.length > 4 && (
              <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center border-2 border-white">
                <span className="text-slate-600 text-[9px] font-bold">+{project.members.length - 4}</span>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-[17px] sm:text-xl font-bold text-slate-800 flex items-center gap-2.5">
          <IconChip icon={FolderKanban} />
          Projects
        </h2>
        {canEdit && (
          <Btn tone="primary" onClick={() => setShowNewProject(true)}>
            <Plus size={15} /> New project
          </Btn>
        )}
      </div>

      {/* A skeleton of the list and the calendar head while the projects load;
          the real list grows from it (design language, "grow"). */}
      <SmoothHeight>
      {loading ? (
        <ProjectsSkeleton />
      ) : projects.length === 0 ? (
        <SkeletonSized className="tk-card p-8 text-center animate-fade-in">
          <FolderKanban size={32} className="text-amber-300 mx-auto mb-2.5" />
          <p className="text-slate-500 text-sm">No projects yet.</p>
          {canEdit && (
            <button
              onClick={() => setShowNewProject(true)}
              className="mt-3 text-sm text-amber-700 hover:text-amber-800 font-semibold"
            >
              Create your first project
            </button>
          )}
        </SkeletonSized>
      ) : (
        <div className="space-y-4 animate-fade-in">
          {/* Active Projects */}
          {activeProjects.length > 0 && (
            <div>
              <motion.div
                variants={containerVariants}
                initial="hidden"
                animate="show"
                className="tk-card divide-y divide-amber-900/[0.06] overflow-hidden"
              >
                {visibleActive.map(p => renderProjectCard(p))}
              </motion.div>

              {activeVisibleCount < activeProjects.length && (
                <button
                  onClick={() => setActiveVisibleCount(c => c + ACTIVE_PAGE_SIZE)}
                  className="w-full mt-2 h-9 text-[12.5px] text-amber-700 hover:text-amber-800 font-semibold border border-dashed border-amber-300/70 rounded-full hover:bg-amber-50 transition-colors"
                >
                  Load more
                </button>
              )}
            </div>
          )}

          {/* Recently Completed */}
          {completedProjects.length > 0 && (
            <div>
              <button
                onClick={() => setShowClosedProjects(!showClosedProjects)}
                className="flex items-center gap-2 text-[13px] text-slate-600 hover:text-amber-800 font-semibold mb-2"
              >
                {showClosedProjects ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                <CheckCircle2 size={14} className="text-emerald-500" />
                Completed projects
                <span className="text-[12px] font-medium text-slate-400 tabular-nums">{completedProjects.length}</span>
              </button>

              {showClosedProjects && (
                <div className="space-y-2">
                  {/* Search/filter — always visible when closed list is open */}
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={closedSearch}
                      onChange={e => setClosedSearch(e.target.value)}
                      placeholder="Search completed projects"
                      className="tk-input !pl-9"
                    />
                  </div>

                  <motion.div
                    variants={containerVariants}
                    initial="hidden"
                    animate="show"
                    className="tk-card divide-y divide-amber-900/[0.06] overflow-hidden"
                  >
                    {filteredClosed.map(p => renderProjectCard(p))}
                    {filteredClosed.length === 0 && closedSearch && (
                      <p className="text-sm text-slate-400 text-center py-4">No matching projects</p>
                    )}
                  </motion.div>

                  {!closedSearch && closedVisibleCount < completedProjects.length && (
                    <button
                      onClick={() => setClosedVisibleCount(c => c + CLOSED_PAGE_SIZE)}
                      className="w-full h-9 text-[12.5px] text-amber-700 hover:text-amber-800 font-semibold border border-dashed border-amber-300/70 rounded-full hover:bg-amber-50 transition-colors"
                    >
                      Load more
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Monthly Project Calendar */}
          <div className="pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="font-display text-[15px] font-bold text-slate-800 flex items-center gap-2">
                <CalendarIcon size={16} className="text-amber-600" />
                Project calendar
              </h3>
              <span className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white border border-amber-900/[0.12] shadow-[0_1px_2px_rgba(120,53,15,.05)]">
                <button onClick={goToPrevMonth} aria-label="Previous month" className="w-8 h-8 inline-flex items-center justify-center rounded-full text-slate-500 hover:text-amber-700 hover:bg-amber-50 transition">
                  <ChevronLeft size={16} />
                </button>
                <span className="text-[13px] font-semibold text-slate-800 px-1.5 whitespace-nowrap">{monthLabel}</span>
                <button onClick={goToNextMonth} aria-label="Next month" className="w-8 h-8 inline-flex items-center justify-center rounded-full text-slate-500 hover:text-amber-700 hover:bg-amber-50 transition">
                  <ChevronRight size={16} />
                </button>
              </span>
            </div>

            {calendarProjects.length === 0 ? (
              <div className="tk-card p-6 text-center">
                <p className="text-sm text-slate-400">No projects with dates in this month.</p>
              </div>
            ) : (
              <div className="tk-card overflow-hidden">
                <div className="overflow-x-auto">
                  {/* 30px a day fits a whole month in the desktop card; a phone scrolls inside it. */}
                  <div style={{ minWidth: `${Math.max(daysInMonth * 30 + 160, 600)}px` }}>
                    <div className="flex border-b border-amber-900/[0.07] bg-[#fffaf2]">
                      <div className="w-40 flex-shrink-0 p-2 text-[11.5px] font-semibold text-amber-900/70 border-r border-amber-900/[0.07]">
                        Project
                      </div>
                      <div className="flex flex-1">
                        {Array.from({ length: daysInMonth }, (_, i) => {
                          const dayNum = i + 1
                          const dayStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`
                          const isToday = dayStr === todayStr
                          const dayOfWeek = new Date(calYear, calMonth, dayNum).getDay()
                          const isWeekend = dayOfWeek === 0 || dayOfWeek === 6

                          return (
                            <div
                              key={dayNum}
                              className={`flex-1 min-w-[30px] text-center py-1.5 text-[10.5px] tabular-nums border-r border-amber-900/[0.04] last:border-r-0 ${
                                isToday ? 'bg-orange-100 text-orange-700 font-bold' :
                                isWeekend ? 'text-slate-400 bg-amber-900/[0.02]' : 'text-slate-500'
                              }`}
                            >
                              {dayNum}
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    {calendarProjects.map((project, pIdx) => {
                      const barColor = getProjectColor(pIdx)
                      const pStart = project.start_date || project.end_date!
                      const pEnd = project.end_date || project.start_date!
                      const subtaskDueDays = new Set<number>()
                      const subtaskStatusByDay: Record<number, TaskStatus> = {}
                      project.subtasks.forEach(s => {
                        if (s.due_date && isDateInMonth(s.due_date)) {
                          const day = getDayNumber(s.due_date)
                          subtaskDueDays.add(day)
                          subtaskStatusByDay[day] = s.status
                        }
                      })

                      return (
                        <div
                          key={project.id}
                          className="flex border-b border-amber-900/[0.05] last:border-b-0 hover:bg-amber-50/40 transition-colors cursor-pointer"
                          onClick={() => setSelectedProject(project)}
                        >
                          <div className="w-40 flex-shrink-0 p-2 text-[12px] font-medium text-slate-700 border-r border-amber-900/[0.07] flex items-center gap-1.5">
                            <div className={`w-2 h-2 rounded-full flex-shrink-0 ${barColor}`} />
                            <span className="min-w-0 break-words leading-snug">{project.title}</span>
                          </div>
                          <div className="flex flex-1">
                            {Array.from({ length: daysInMonth }, (_, i) => {
                              const dayNum = i + 1
                              const dayStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`
                              const isInRange = dayStr >= pStart && dayStr <= pEnd
                              const isRangeStart = dayStr === pStart
                              const isRangeEnd = dayStr === pEnd
                              const hasSubtask = subtaskDueDays.has(dayNum)
                              const subtaskStatus = subtaskStatusByDay[dayNum]
                              const isToday = dayStr === todayStr

                              return (
                                <div
                                  key={dayNum}
                                  className={`flex-1 min-w-[30px] min-h-[40px] relative flex items-center justify-center border-r border-amber-900/[0.03] last:border-r-0 ${
                                    isToday ? 'bg-orange-50/60' : ''
                                  }`}
                                >
                                  {isInRange && (
                                    <div
                                      className={`absolute inset-y-2.5 inset-x-0 ${barColor} opacity-40 ${
                                        isRangeStart ? 'rounded-l-full ml-1' : ''
                                      } ${isRangeEnd ? 'rounded-r-full mr-1' : ''}`}
                                    />
                                  )}
                                  {hasSubtask && (
                                    <div
                                      className={`relative z-10 w-3 h-3 rounded-full border-2 border-white shadow-sm ${
                                        subtaskStatus ? STATUS_DOT_COLORS[subtaskStatus] : 'bg-slate-400'
                                      }`}
                                      title={`Subtask due ${dayStr}`}
                                    />
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </SmoothHeight>

      <AnimatePresence>
        {selectedProject && (
          <ProjectCard
            key={selectedProject.id}
            project={selectedProject}
            canEdit={canEdit}
            canCheck={canCheck}
            onClose={() => setSelectedProject(null)}
            onUpdated={handleProjectUpdated}
            availableAssignees={availableAssignees}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showNewProject && (
          <NewProjectForm
            onClose={() => setShowNewProject(false)}
            onProjectCreated={() => { loadProjects(); setShowNewProject(false) }}
            currentUserId={userId}
            availableAssignees={availableAssignees}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
