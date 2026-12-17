'use client'

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence, Reorder } from 'framer-motion'
import {
  Folder, File, Plus, Trash2, ChevronRight, ChevronDown,
  X, Circle, CircleDot, CheckCircle2, Users, Link2, FileText,
  Youtube, Upload, BarChart2, ExternalLink, Play, Edit3, Check, Eye, Star,
  GripVertical, ShieldCheck, Send, Paperclip, Loader2, User,
} from 'lucide-react'
import {
  ClassroomFolder, ClassroomFile, FileProgress, FileSubmission,
  FolderType, FileStatus, SubmissionType, ClassroomWithDetails,
  createFolder, fetchFolders, deleteFolder, updateFolder, updateFolderOrder,
  createFile, fetchFilesForFolder, deleteFile,
  updateFileProgress, fetchFileProgress, fetchProgressForStudent,
  fetchProgressForFiles,
  submitWork, fetchSubmissions, fetchStudentSubmissionsForFiles, fetchStudentMembers,
  fetchProfilesByIds,
  ClassroomMember,
  extractYouTubeEmbedUrl, uploadClassroomFile, uploadSubmissionFile,
} from '@/lib/classrooms'
import { UserRole, UserProfile } from '@/lib/supabase'
import Avatar from '@/components/Avatar'
import ModalShell from '@/components/ui/ModalShell'
import { SmoothHeight } from '@/components/ui/Grow'
import { FieldLabel, ToggleCard, PointsPicker, INPUT_CLASS } from '@/components/classrooms/WorkFormKit'
import { safeHref } from '@/lib/safeUrl'
import { askConfirm, tellUser, SHEET_BTN_GHOST, SHEET_BTN_PRIMARY } from '@/components/ui/sheet'
import {
  FolderListSkeleton, ClassworkRowsSkeleton, StudentStatusRowsSkeleton, LoadingFrame, skeletonRowCount,
} from '@/components/classrooms/ClassroomSkeletons'

interface FolderFileViewProps {
  classroomId: string
  userId: string
  userRole: UserRole
  type: FolderType
  classroom: ClassroomWithDetails
}

// ─── Status config ────────────────────────────────────────────────────────────

const STATUS_ICON: Record<FileStatus, React.ReactNode> = {
  not_done:  <Circle      size={18} className="text-red-400" />,
  partial:   <CircleDot   size={18} className="text-amber-500" />,
  done:      <CheckCircle2 size={18} className="text-yellow-500" />,
  completed: <CheckCircle2 size={18} className="text-green-500" />,
}

const STATUS_LABEL: Record<FileStatus, string> = {
  not_done: 'Not done',
  partial:  'Partial',
  done:     'Checking',
  completed:'Completed',
}

const STATUS_BG: Record<FileStatus, string> = {
  not_done: 'bg-red-50 text-red-600 border-red-200',
  partial:  'bg-amber-50 text-amber-600 border-amber-200',
  done:     'bg-yellow-50 text-yellow-600 border-yellow-200',
  completed:'bg-green-50 text-green-600 border-green-200',
}

function getNextStatus(
  current: FileStatus,
  isStaff: boolean,
  requiresCheck: boolean,
): FileStatus {
  if (isStaff) {
    const cycle: FileStatus[] = requiresCheck
      ? ['not_done', 'partial', 'done', 'completed']
      : ['not_done', 'partial', 'completed']
    return cycle[(cycle.indexOf(current) + 1) % cycle.length]
  }
  const cycle: FileStatus[] = requiresCheck
    ? ['not_done', 'partial', 'done']
    : ['not_done', 'partial', 'completed']
  return cycle[(cycle.indexOf(current) + 1) % cycle.length]
}

type AttachmentType = 'youtube' | 'image' | 'doc' | 'other'

const DOC_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv', 'rtf']
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico']

function getAttachmentType(url: string, name: string | null): AttachmentType {
  if (extractYouTubeEmbedUrl(url)) return 'youtube'
  const ext = ((name || url).split('.').pop() || '').toLowerCase().split('?')[0]
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image'
  if (DOC_EXTENSIONS.includes(ext)) return 'doc'
  return 'other'
}

function googleDocsViewerUrl(url: string): string {
  return `https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`
}

// ─── Drag-and-drop wrappers ───────────────────────────────────────────────────

function FolderList({ canManage, folders, onReorder, children }: {
  canManage: boolean
  folders: ClassroomFolder[]
  onReorder: (f: ClassroomFolder[]) => void
  children: React.ReactNode
}) {
  if (canManage) {
    return (
      <Reorder.Group as="div" axis="y" values={folders} onReorder={onReorder} className="space-y-2">
        {children}
      </Reorder.Group>
    )
  }
  return <div className="space-y-2">{children}</div>
}

function FolderItem({ canManage, folder, onDragEnd, children }: {
  canManage: boolean
  folder: ClassroomFolder
  onDragEnd: () => void
  children: React.ReactNode
}) {
  if (canManage) {
    return (
      <Reorder.Item
        as="div"
        value={folder}
        onDragEnd={onDragEnd}
        className="border rounded-2xl overflow-hidden border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,.05),0_10px_24px_-18px_rgba(15,23,42,.4)]"
        whileDrag={{ boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 10, scale: 1.01 }}
      >
        {children}
      </Reorder.Item>
    )
  }
  return (
    <div className="border rounded-2xl overflow-hidden border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,.05),0_10px_24px_-18px_rgba(15,23,42,.4)]">
      {children}
    </div>
  )
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function FolderFileView({
  classroomId, userId, userRole, type, classroom,
}: FolderFileViewProps) {
  const isStudent  = userRole === 'student'
  const isStaff    = !isStudent
  const canManage  = isStaff  // staff + smartboard can create/edit

  // Core data
  const [folders,           setFolders]           = useState<ClassroomFolder[]>([])
  const [expandedFolder,    setExpandedFolder]    = useState<string | null>(null)
  const [folderFiles,       setFolderFiles]       = useState<Record<string, ClassroomFile[]>>({})
  const [studentProgress,   setStudentProgress]   = useState<Record<string, FileStatus>>({})
  const [studentSubmissions,setStudentSubmissions]= useState<Record<string, FileSubmission>>({})
  const [loading,           setLoading]           = useState(true)
  // File creators, keyed by user id — shown on each file row when there's
  // room, so students can see who set the classwork.
  const [creators,          setCreators]          = useState<Record<string, UserProfile>>({})

  // Staff per-folder progress
  const [students,              setStudents]              = useState<(ClassroomMember & { user: UserProfile })[]>([])
  const [studentsLoaded,        setStudentsLoaded]        = useState(false)
  const [folderAllProgress,     setFolderAllProgress]     = useState<Record<string, FileProgress[]>>({})
  const [showFolderProgress,    setShowFolderProgress]    = useState<string | null>(null)

  // Modals
  const [showNewFolder,   setShowNewFolder]   = useState(false)
  const [showNewFile,     setShowNewFile]     = useState<string | null>(null)
  const [showTracking,    setShowTracking]    = useState<string | null>(null)
  const [trackingData,    setTrackingData]    = useState<{
    file: ClassroomFile | null
    progress: FileProgress[]
    submissions: FileSubmission[]
  }>({ file: null, progress: [], submissions: [] })
  const [trackingUpdating, setTrackingUpdating] = useState<string | null>(null)
  const [trackingLoading,  setTrackingLoading]  = useState(false)
  const [showSubmit,      setShowSubmit]      = useState<string | null>(null)
  const [submitContent,   setSubmitContent]   = useState('')
  const [submitFile,      setSubmitFile]      = useState<File | null>(null)
  const [submittingWork,  setSubmittingWork]  = useState(false)
  const [videoUrl,        setVideoUrl]        = useState<string | null>(null)
  const [imageUrl,        setImageUrl]        = useState<string | null>(null)
  const [docViewerUrl,    setDocViewerUrl]    = useState<string | null>(null)
  const [expandedSub, setExpandedSub] = useState<{ name: string; sub: FileSubmission } | null>(null)

  // Folder editing
  const [editingFolder,    setEditingFolder]    = useState<string | null>(null)
  const [editFolderTitle,  setEditFolderTitle]  = useState('')
  const [editFolderDesc,   setEditFolderDesc]   = useState('')
  const [savingFolder,     setSavingFolder]     = useState(false)

  // New folder form
  const [newFolderTitle, setNewFolderTitle] = useState('')
  const [newFolderDesc,  setNewFolderDesc]  = useState('')

  // New file form
  const [newFileTitle,               setNewFileTitle]               = useState('')
  const [newFileDesc,                setNewFileDesc]                = useState('')
  const [newFileDue,                 setNewFileDue]                 = useState('')
  const [newFileRequiresSubmission,  setNewFileRequiresSubmission]  = useState(false)
  const [newFileSubmissionType,      setNewFileSubmissionType]      = useState<SubmissionType>('text')
  const [newFileRequiresCheck,       setNewFileRequiresCheck]       = useState(false)
  const [newFileEduPoints,           setNewFileEduPoints]           = useState(1)
  const [newFileAttachmentMode,      setNewFileAttachmentMode]      = useState<'none' | 'youtube' | 'upload' | 'link'>('none')
  const [newFileYoutubeUrl,          setNewFileYoutubeUrl]          = useState('')
  const [newFileLinkUrl,             setNewFileLinkUrl]             = useState('')
  const [newFileUpload,              setNewFileUpload]              = useState<File | null>(null)
  const [uploadingFile,              setUploadingFile]              = useState(false)
  const [newFileDueError,            setNewFileDueError]            = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // ─── Load ──────────────────────────────────────────────────────────────────

  const loadFolders = useCallback(async () => {
    setLoading(true)
    const data = await fetchFolders(classroomId, type)
    setFolders(data)
    setLoading(false)
  }, [classroomId, type])

  useEffect(() => { loadFolders() }, [loadFolders])

  useEffect(() => {
    if (isStaff) {
      fetchStudentMembers(classroomId).then(list => { setStudents(list); setStudentsLoaded(true) })
    }
  }, [isStaff, classroomId])

  const loadFiles = async (folderId: string) => {
    const files = await fetchFilesForFolder(folderId)
    setFolderFiles(prev => ({ ...prev, [folderId]: files }))
    fetchProfilesByIds(files.map(f => f.created_by)).then(map => setCreators(prev => ({ ...prev, ...map })))

    if (files.length === 0) return

    const fileIds = files.map(f => f.id)

    if (isStudent) {
      const submissionFileIds = files.filter(f => f.requires_submission).map(f => f.id)
      const [progress, submissions] = await Promise.all([
        fetchProgressForStudent(userId, fileIds),
        fetchStudentSubmissionsForFiles(submissionFileIds, userId),
      ])

      const progressMap: Record<string, FileStatus> = {}
      for (const p of progress) progressMap[p.file_id] = p.status as FileStatus
      setStudentProgress(prev => ({ ...prev, ...progressMap }))

      const subMap: Record<string, FileSubmission> = {}
      for (const sub of submissions) subMap[sub.file_id] = sub
      setStudentSubmissions(prev => ({ ...prev, ...subMap }))
    }

    if (isStaff) {
      const allProgress = await fetchProgressForFiles(fileIds)
      setFolderAllProgress(prev => ({ ...prev, [folderId]: allProgress }))
    }
  }

  const toggleFolder = (folderId: string) => {
    if (expandedFolder === folderId) {
      setExpandedFolder(null)
      setShowFolderProgress(null)
    } else {
      setExpandedFolder(folderId)
      setShowFolderProgress(null)
      if (!folderFiles[folderId]) {
        loadFiles(folderId)
      }
    }
  }

  // ─── CRUD ──────────────────────────────────────────────────────────────────

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFolderTitle.trim()) return
    const result = await createFolder({
      classroom_id: classroomId, type,
      title: newFolderTitle.trim(),
      description: newFolderDesc.trim() || undefined,
    }, userId)
    if (result) {
      setFolders(prev => [...prev, result])
      setNewFolderTitle(''); setNewFolderDesc('')
      setShowNewFolder(false)
    } else {
      tellUser('Folder not created', 'You may not have permission to add folders here, or the connection dropped. Try again.')
    }
  }

  const resetNewFileForm = () => {
    setNewFileTitle(''); setNewFileDesc(''); setNewFileDue('')
    setNewFileRequiresSubmission(false); setNewFileSubmissionType('text')
    setNewFileRequiresCheck(false); setNewFileEduPoints(1)
    setNewFileAttachmentMode('none'); setNewFileYoutubeUrl(''); setNewFileUpload(null); setNewFileLinkUrl('')
    setNewFileDueError(false)
  }

  const handleCreateFile = async (e: React.FormEvent, folderId: string) => {
    e.preventDefault()
    if (!newFileTitle.trim()) return
    if (!newFileDue) { setNewFileDueError(true); return }

    setNewFileDueError(false)
    setUploadingFile(true)
    let attachmentUrl: string | undefined
    let attachmentName: string | undefined

    if (newFileAttachmentMode === 'youtube' && newFileYoutubeUrl.trim()) {
      const embed = extractYouTubeEmbedUrl(newFileYoutubeUrl.trim())
      if (!embed) {
        tellUser('That is not a YouTube link', 'Paste a youtube.com or youtu.be address.')
        setUploadingFile(false)
        return
      }
      attachmentUrl = newFileYoutubeUrl.trim()
    } else if (newFileAttachmentMode === 'link' && newFileLinkUrl.trim()) {
      attachmentUrl = newFileLinkUrl.trim()
      attachmentName = 'Link'
    } else if (newFileAttachmentMode === 'upload' && newFileUpload) {
      const uploaded = await uploadClassroomFile(classroomId, newFileUpload)
      if ('error' in uploaded) {
        tellUser('Upload failed', uploaded.error)
        setUploadingFile(false)
        return
      }
      attachmentUrl = uploaded.url
      attachmentName = uploaded.name
    }

    const result = await createFile({
      folder_id: folderId,
      title: newFileTitle.trim(),
      description: newFileDesc.trim() || undefined,
      due_date: newFileDue || undefined,
      requires_submission: newFileRequiresSubmission,
      submission_type: newFileRequiresSubmission ? newFileSubmissionType : undefined,
      requires_check: newFileRequiresCheck,
      edu_points: newFileEduPoints,
      attachment_url: attachmentUrl,
      attachment_name: attachmentName,
    }, userId)

    setUploadingFile(false)

    if (result) {
      setFolderFiles(prev => ({
        ...prev,
        [folderId]: [result, ...(prev[folderId] || [])],
      }))
      resetNewFileForm()
      setShowNewFile(null)
    }
  }

  const handleDeleteFolder = async (folderId: string) => {
    if (!(await askConfirm({ title: 'Delete this folder?', body: 'Every file in it is deleted too.', danger: true }))) return
    if (await deleteFolder(folderId)) {
      setFolders(prev => prev.filter(f => f.id !== folderId))
    }
  }

  const openEditFolder = (folder: ClassroomFolder) => {
    setEditingFolder(folder.id)
    setEditFolderTitle(folder.title)
    setEditFolderDesc(folder.description || '')
  }

  const handleSaveFolder = async (folderId: string) => {
    if (!editFolderTitle.trim()) return
    setSavingFolder(true)
    const ok = await updateFolder(folderId, {
      title: editFolderTitle.trim(),
      description: editFolderDesc.trim() || null,
      due_date: null,
    })
    setSavingFolder(false)
    if (ok) {
      setFolders(prev => prev.map(f =>
        f.id === folderId
          ? { ...f, title: editFolderTitle.trim(), description: editFolderDesc.trim() || null }
          : f
      ))
      setEditingFolder(null)
    }
  }

  const handleDeleteFile = async (fileId: string, folderId: string) => {
    if (!(await askConfirm({ title: 'Delete this file?', body: 'Students lose their progress on it.', danger: true }))) return
    if (await deleteFile(fileId)) {
      setFolderFiles(prev => ({
        ...prev,
        [folderId]: (prev[folderId] || []).filter(f => f.id !== fileId),
      }))
    }
  }

  // ─── Folder reordering ─────────────────────────────────────────────────────

  const saveFolderOrder = useCallback((orderedFolders: ClassroomFolder[]) => {
    Promise.all(orderedFolders.map((f, idx) => updateFolderOrder(f.id, idx)))
  }, [])

  const foldersRef = useRef(folders)
  useEffect(() => { foldersRef.current = folders }, [folders])

  const handleFolderDragEnd = useCallback(() => {
    saveFolderOrder(foldersRef.current)
  }, [saveFolderOrder])

  // ─── Progress / Status ─────────────────────────────────────────────────────

  const handleStatusToggle = async (fileId: string, file: ClassroomFile) => {
    const current = studentProgress[fileId] || 'not_done'

    if (file.requires_submission && studentSubmissions[fileId]) return

    if (file.requires_submission && current === 'partial' && !studentSubmissions[fileId]) {
      setShowSubmit(fileId)
      return
    }

    const next = getNextStatus(current, false, file.requires_check)
    const success = await updateFileProgress(fileId, userId, next)
    if (success) setStudentProgress(prev => ({ ...prev, [fileId]: next }))
  }

  const handleTrackingStatusClick = async (
    fileId: string,
    studentId: string,
    currentStatus: FileStatus,
    requiresCheck: boolean,
  ) => {
    setTrackingUpdating(studentId)
    const next = getNextStatus(currentStatus, true, requiresCheck)
    const success = await updateFileProgress(fileId, studentId, next)
    if (success) {
      setTrackingData(prev => {
        const updated = prev.progress.filter(p => !(p.file_id === fileId && p.student_id === studentId))
        return {
          ...prev,
          progress: [...updated, { id: '', file_id: fileId, student_id: studentId, status: next, updated_at: new Date().toISOString() }],
        }
      })
      setFolderAllProgress(prev => {
        const folderId = Object.keys(folderFiles).find(fid =>
          (folderFiles[fid] || []).some(f => f.id === fileId)
        )
        if (!folderId) return prev
        const updated = (prev[folderId] || []).filter(
          p => !(p.file_id === fileId && p.student_id === studentId)
        )
        return {
          ...prev,
          [folderId]: [...updated, { id: '', file_id: fileId, student_id: studentId, status: next, updated_at: new Date().toISOString() }],
        }
      })
    }
    setTrackingUpdating(null)
  }

  const handleShowTracking = async (fileId: string) => {
    const file = Object.values(folderFiles).flat().find(f => f.id === fileId) ?? null
    setShowTracking(fileId)
    setTrackingData({ file, progress: [], submissions: [] })
    setTrackingLoading(true)
    const [progress, submissions] = await Promise.all([
      fetchFileProgress(fileId),
      fetchSubmissions(fileId),
    ])
    setTrackingData({ file, progress, submissions })
    setTrackingLoading(false)
  }

  const handleSubmitWork = async (fileId: string) => {
    const file = Object.values(folderFiles).flat().find(f => f.id === fileId)

    let subType: SubmissionType = 'text'
    let content = submitContent.trim()

    if (submitFile) {
      setSubmittingWork(true)
      const uploaded = await uploadSubmissionFile(fileId, userId, submitFile)
      if ('error' in uploaded) {
        setSubmittingWork(false)
        tellUser('Upload failed', uploaded.error)
        return
      }
      content = uploaded.url
      subType = 'file'
    } else if (submitContent.trim().match(/^https?:\/\//)) {
      subType = 'link'
    } else {
      if (!content) return
      subType = 'text'
    }

    setSubmittingWork(true)
    const success = await submitWork(fileId, userId, content, subType)
    setSubmittingWork(false)
    if (success) {
      setStudentSubmissions(prev => ({
        ...prev,
        [fileId]: {
          id: '', file_id: fileId, student_id: userId,
          content, submission_type: subType,
          submitted_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        },
      }))
      const next = getNextStatus('partial', false, file?.requires_check || false)
      await updateFileProgress(fileId, userId, next)
      setStudentProgress(prev => ({ ...prev, [fileId]: next }))
      setSubmitContent('')
      setSubmitFile(null)
      setShowSubmit(null)
    }
  }

  // ─── Computed helpers ──────────────────────────────────────────────────────

  const isOverdue = (d: string | null) =>
    !!d && new Date(d) < new Date(new Date().toDateString())

  const getStudentFolderStats = (folderId: string, studentId: string) => {
    const files  = folderFiles[folderId] || []
    const allProg = folderAllProgress[folderId] || []
    if (files.length === 0) return null
    const getStatus = (fileId: string): FileStatus =>
      (allProg.find(p => p.file_id === fileId && p.student_id === studentId)?.status as FileStatus) || 'not_done'
    const completed = files.filter(f => getStatus(f.id) === 'completed').length
    const done      = files.filter(f => ['done', 'completed'].includes(getStatus(f.id))).length
    return { completed, done, total: files.length }
  }

  const getFolderSummary = (folderId: string) => {
    if (isStudent) {
      const files = folderFiles[folderId] || []
      if (files.length === 0) return null
      const completed = files.filter(f => studentProgress[f.id] === 'completed').length
      const done      = files.filter(f => ['done', 'completed'].includes(studentProgress[f.id] || 'not_done')).length
      return { completed, done, total: files.length }
    }
    return null
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  if (loading) return <FolderListSkeleton canManage={canManage} />

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 ">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-slate-100">
            <Folder size={16} className="text-slate-600" />
          </div>
          <div>
            <h2 className="font-semibold text-slate-800 text-sm">Content</h2>
            <p className="text-xs text-slate-500">{folders.length} folder{folders.length !== 1 ? 's' : ''}</p>
          </div>
        </div>
        {canManage && (
          <button
            onClick={() => setShowNewFolder(!showNewFolder)}
            className="keep-round flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold text-white transition-all shadow-lg shadow-slate-900/20 bg-slate-800 hover:bg-slate-900 active:scale-95 flex-shrink-0"
          >
            <Plus size={13} /> New folder
          </button>
        )}
      </div>

      {/* New Folder Form */}
      <AnimatePresence>
        {showNewFolder && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            onSubmit={handleCreateFolder}
            className="rounded-2xl p-3 sm:p-4 space-y-2.5 overflow-hidden border bg-white border-slate-200"
          >
            <p className="text-xs font-semibold text-slate-600">New folder</p>
            <input
              type="text" value={newFolderTitle}
              onChange={e => setNewFolderTitle(e.target.value)}
              placeholder="Folder title"
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400/50 bg-white"
              autoFocus
            />
            <textarea
              value={newFolderDesc}
              onChange={e => setNewFolderDesc(e.target.value)}
              placeholder="Description (optional)" rows={2}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400/50 resize-none bg-white"
            />
            <div className="flex items-center gap-2 justify-end">
              <button type="button" onClick={() => setShowNewFolder(false)} className={SHEET_BTN_GHOST}>Cancel</button>
              <button type="submit" disabled={!newFolderTitle.trim()} className={SHEET_BTN_PRIMARY}>Create folder</button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Folders List */}
      {folders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-3 bg-slate-100">
            <Folder size={26} className="text-slate-500" />
          </div>
          <p className="text-slate-700 font-semibold text-sm mb-1">No folders yet</p>
          <p className="text-slate-600 text-xs">
            {canManage ? 'Create the first content folder above.' : 'No content has been added yet.'}
          </p>
        </div>
      ) : (
        <FolderList canManage={canManage} folders={folders} onReorder={setFolders}>
          {folders.map((folder) => {
            const isExpanded = expandedFolder === folder.id
            const files      = folderFiles[folder.id] || []
            // Not read yet (the folder was only just opened) — as opposed to
            // read and empty, which says so.
            const filesLoaded = folderFiles[folder.id] !== undefined
            const summary    = isExpanded ? getFolderSummary(folder.id) : null

            return (
              <FolderItem key={folder.id} canManage={canManage} folder={folder} onDragEnd={handleFolderDragEnd}>
                {/* Folder Header */}
                {/* A div, not a <button>: the edit and delete buttons sit inside it,
                    and a button cannot hold another one. */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => toggleFolder(folder.id)}
                  onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleFolder(folder.id) } }}
                  className="w-full flex items-center gap-3 px-3 sm:px-4 py-2.5 hover:bg-slate-50 transition-colors text-left cursor-pointer focus-visible:outline-none focus-visible:bg-slate-50"
                >
                  <div className="p-2 rounded-xl flex-shrink-0 bg-slate-100">
                    <Folder size={16} className="text-slate-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="min-w-0 font-semibold text-slate-800 text-sm break-words">{folder.title}</span>
                    </div>
                    {folder.description && (
                      <p className="min-w-0 text-xs text-slate-600 break-words mt-0.5">{folder.description}</p>
                    )}
                    {isStudent && summary && (
                      <div className="flex items-center gap-2 mt-1">
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden max-w-[80px]">
                          <div
                            className="h-full rounded-full transition-all bg-slate-400"
                            style={{ width: summary.total > 0 ? `${Math.round((summary.completed / summary.total) * 100)}%` : '0%' }}
                          />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-600">{summary.completed}/{summary.total}</span>
                      </div>
                    )}
                  </div>
                  {isExpanded
                    ? <ChevronDown size={16} className="text-slate-400 flex-shrink-0" />
                    : <ChevronRight size={16} className="text-slate-400 flex-shrink-0" />
                  }
                  {canManage && (
                    <div className="flex items-center gap-0.5 flex-shrink-0" onClick={e => e.stopPropagation()}>
                      <div
                        className="p-1.5 text-slate-400 hover:text-slate-600 cursor-grab active:cursor-grabbing rounded-lg transition-colors"
                        title="Drag to reorder"
                      >
                        <GripVertical size={13} />
                      </div>
                      <button
                        onClick={() => openEditFolder(folder)}
                        className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                        title="Edit folder"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        onClick={() => handleDeleteFolder(folder.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline folder edit form */}
                {canManage && editingFolder === folder.id && (
                  <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/30 space-y-2">
                    <input
                      type="text"
                      value={editFolderTitle}
                      onChange={e => setEditFolderTitle(e.target.value)}
                      placeholder="Folder title"
                      className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400/50 bg-white"
                      autoFocus
                    />
                    <textarea
                      value={editFolderDesc}
                      onChange={e => setEditFolderDesc(e.target.value)}
                      placeholder="Description (optional)"
                      rows={2}
                      className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400/50 resize-none bg-white"
                    />
                    <div className="flex items-center gap-2 justify-end">
                      <button
                        onClick={() => setEditingFolder(null)}
                        className="text-xs text-slate-500 hover:text-slate-700 px-2 py-1"
                      >Cancel</button>
                      <button
                        onClick={() => handleSaveFolder(folder.id)}
                        disabled={savingFolder || !editFolderTitle.trim()}
                        className="flex items-center gap-1 text-xs bg-slate-700 text-white rounded-lg px-3 py-1.5 hover:bg-slate-900 disabled:opacity-50 transition-colors"
                      >
                        <Check size={12} /> {savingFolder ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Expanded Content */}
                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="border-t border-slate-100 bg-slate-50/40 overflow-hidden"
                    >
                      {/* Staff: per-folder progress bar */}
                      {isStaff && students.length > 0 && (
                        <div className="px-4 pt-3 pb-1">
                          <button
                            onClick={() => setShowFolderProgress(
                              showFolderProgress === folder.id ? null : folder.id
                            )}
                            className="flex items-center gap-2 text-xs font-medium text-slate-500 hover:text-indigo-600 transition-colors mb-2"
                          >
                            <BarChart2 size={13} />
                            Student progress
                            {showFolderProgress === folder.id
                              ? <ChevronDown size={13} />
                              : <ChevronRight size={13} />
                            }
                          </button>

                          <AnimatePresence>
                            {showFolderProgress === folder.id && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                className="overflow-hidden mb-3"
                              >
                                {files.length === 0 ? (
                                  <p className="text-xs text-slate-600 pb-2">No files in this folder yet.</p>
                                ) : students.length === 0 ? (
                                  <p className="text-xs text-slate-600 pb-2">No students enrolled.</p>
                                ) : (
                                  <div className="space-y-1.5 bg-slate-50 rounded-xl p-3">
                                    {students.map(s => {
                                      const stats = getStudentFolderStats(folder.id, s.user_id)
                                      const pct   = stats ? Math.round((stats.completed / stats.total) * 100) : 0
                                      return (
                                        <div key={s.user_id} className="flex items-center gap-3">
                                          <Avatar avatarUrl={s.user.avatar_url} name={s.user.full_name} size={28} userId={s.user_id} />
                                          <span className="min-w-0 text-xs font-medium text-slate-700 w-32 break-words flex-shrink-0">
                                            {s.user.full_name}
                                          </span>
                                          <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                                            <div
                                              className="h-full bg-slate-400 rounded-full transition-all"
                                              style={{ width: `${pct}%` }}
                                            />
                                          </div>
                                          <span className="text-xs text-slate-500 w-12 text-right flex-shrink-0">
                                            {stats ? `${stats.completed}/${stats.total}` : `0/${files.length}`}
                                          </span>
                                        </div>
                                      )
                                    })}
                                  </div>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      )}

                      <div className="px-3 pb-3 pt-1">
                        {/* Add Classwork Button */}
                        {canManage && (
                          <button
                            onClick={() => {
                              resetNewFileForm()
                              setShowNewFile(showNewFile === folder.id ? null : folder.id)
                            }}
                            className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg mb-2 transition-colors text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200"
                          >
                            <Plus size={12} /> Add classwork
                          </button>
                        )}

                        {/* File List — grows from its skeleton rows, and fades
                            in once they are in (design language, "grow"). */}
                        <SmoothHeight>
                        {!filesLoaded ? (
                          <ClassworkRowsSkeleton isStudent={isStudent} />
                        ) : files.length === 0 && (
                          <p className="text-xs text-slate-600 text-center py-4 italic animate-fade-in">No classwork in this folder yet</p>
                        )}

                        <div className={`space-y-2 ${filesLoaded ? 'animate-fade-in' : ''}`}>
                        {files.map((file) => {
                          const status     = studentProgress[file.id] || 'not_done'
                          const submission = studentSubmissions[file.id]
                          const fileOverdue = isOverdue(file.due_date)
                          const hasAttachment = !!file.attachment_url
                          const attachType = hasAttachment ? getAttachmentType(file.attachment_url!, file.attachment_name) : 'other'
                          const embedUrl   = attachType === 'youtube' ? extractYouTubeEmbedUrl(file.attachment_url!) : null

                          const accentClass = isStudent
                            ? status === 'completed' ? 'border-l-emerald-400'
                            : status === 'done'      ? 'border-l-yellow-400'
                            : status === 'partial'   ? 'border-l-amber-400'
                            :                          'border-l-slate-200'
                            :                          'border-l-slate-300'

                          return (
                            <div
                              key={file.id}
                              className={`bg-white rounded-xl border border-l-4 border-slate-300 shadow-sm hover:shadow-md transition-all group ${accentClass}`}
                            >
                              <div className="flex items-start gap-3 px-3 py-2.5">
                                {/* Student: Status Toggle */}
                                {isStudent && (() => {
                                  const lockedBySubmission = file.requires_submission && !!studentSubmissions[file.id]
                                  return (
                                    <button
                                      onClick={() => handleStatusToggle(file.id, file)}
                                      className={`flex-shrink-0 mt-0.5 transition-transform hover:scale-110 ${lockedBySubmission ? 'opacity-40 cursor-not-allowed' : ''}`}
                                      title={lockedBySubmission ? 'Status locked after submission' : STATUS_LABEL[status]}
                                      disabled={lockedBySubmission}
                                    >
                                      {STATUS_ICON[status]}
                                    </button>
                                  )
                                })()}

                                {/* Staff: File Icon */}
                                {isStaff && (
                                  <div className="flex-shrink-0 mt-0.5 p-1.5 rounded-lg bg-slate-100">
                                    <File size={13} className="text-slate-500" />
                                  </div>
                                )}

                                {/* File Info */}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`text-sm font-semibold ${
 status === 'completed' ? 'line-through text-slate-500' : 'text-slate-800'
 }`}>
                                      {file.title}
                                    </span>
                                    {isStudent && status !== 'not_done' && (
                                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${STATUS_BG[status]}`}>
                                        {STATUS_LABEL[status]}
                                      </span>
                                    )}
                                    {fileOverdue && (!isStudent || status !== 'completed') && (
                                      <span className="text-[10px] px-1.5 py-0.5 bg-red-100 text-red-600 rounded-full font-semibold">Overdue</span>
                                    )}
                                    {file.requires_submission && (
                                      <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded-full font-medium flex items-center gap-0.5">
                                        <FileText size={9} />
                                        {isStudent && submission ? 'Submitted' : isStudent ? 'Submit required' : 'Submission'}
                                      </span>
                                    )}
                                    {file.requires_check && (
                                      <span className="text-[10px] px-1.5 py-0.5 bg-sky-100 text-sky-600 rounded-full font-medium">Staff check</span>
                                    )}
                                    {file.edu_points > 0 && (
                                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold flex items-center gap-0.5 border ${
 isStudent && status === 'completed'
 ? 'bg-amber-500 text-white border-amber-500'
 : 'bg-amber-50 text-amber-600 border-amber-200'
 }`}>
                                        <Star size={9} className={isStudent && status === 'completed' ? 'fill-current' : ''} />
                                        {isStudent && status === 'completed' ? `+${file.edu_points} EP` : `${file.edu_points} EP`}
                                      </span>
                                    )}
                                    {creators[file.created_by] && (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-500">
                                        <User size={9} /> {creators[file.created_by].full_name}
                                      </span>
                                    )}
                                  </div>
                                  {file.description && (
                                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{file.description}</p>
                                  )}

                                  {/* Attachment */}
                                  {hasAttachment && (
                                    <div className="mt-2">
                                      {attachType === 'image' && (
                                        <button
                                          onClick={() => setImageUrl(file.attachment_url!)}
                                          className="block rounded-xl overflow-hidden border border-slate-200 hover:border-blue-300 transition-all shadow-sm hover:shadow-md max-w-[200px]"
                                        >
                                          <img src={file.attachment_url!} alt={file.attachment_name || 'Image'} className="w-full h-28 object-cover" />
                                        </button>
                                      )}
                                      {attachType === 'youtube' && (
                                        <button
                                          onClick={() => setVideoUrl(embedUrl)}
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-50 text-red-600 text-xs font-medium hover:bg-red-100 transition-colors border border-red-200"
                                        >
                                          <Play size={11} className="fill-current" /> Watch video
                                        </button>
                                      )}
                                      {attachType === 'doc' && (
                                        <button
                                          onClick={() => setDocViewerUrl(googleDocsViewerUrl(file.attachment_url!))}
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 text-slate-600 text-xs font-medium hover:bg-slate-100 transition-colors border border-slate-200"
                                        >
                                          <FileText size={11} />
                                          {file.attachment_name ? file.attachment_name.split('.').slice(0, -1).join('.') || file.attachment_name : 'Open doc'}
                                        </button>
                                      )}
                                      {attachType === 'other' && (
                                        <a
                                          href={safeHref(file.attachment_url)}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 text-slate-600 text-xs font-medium hover:bg-slate-100 transition-colors border border-slate-200"
                                        >
                                          <ExternalLink size={11} /> {file.attachment_name || 'Open link'}
                                        </a>
                                      )}
                                    </div>
                                  )}

                                  {/* Submit button for students */}
                                  {isStudent && file.requires_submission && !submission && (
                                    <button
                                      onClick={() => setShowSubmit(file.id)}
                                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-700 text-white text-xs font-semibold hover:bg-slate-900 transition-colors shadow-sm"
                                    >
                                      <FileText size={11} /> Submit now
                                    </button>
                                  )}
                                </div>

                                {/* Right side: due date + staff actions */}
                                <div className="flex flex-col items-end gap-1.5 flex-shrink-0 self-start">
                                  {file.due_date && (
                                    <span className={`text-[10px] font-medium whitespace-nowrap ${
 fileOverdue && (!isStudent || status !== 'completed')
 ? 'text-red-500 bg-red-50 px-1.5 py-0.5 rounded-lg'
 : 'text-slate-400'
 }`}>
                                      {new Date(file.due_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                    </span>
                                  )}
                                  {isStaff && (
                                    <div className="flex items-center gap-0.5">
                                      <button
                                        onClick={() => handleShowTracking(file.id)}
                                        className="p-1.5 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                                        title="Student tracking"
                                      >
                                        <Users size={13} />
                                      </button>
                                      <button
                                        onClick={() => handleDeleteFile(file.id, folder.id)}
                                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg opacity-0 group-hover:opacity-100 transition-all"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                        </div>
                        </SmoothHeight>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </FolderItem>
            )
          })}
        </FolderList>
      )}

      {/* ── Submit Modal ─────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showSubmit && (
          <ModalShell
            onClose={() => { setShowSubmit(null); setSubmitContent(''); setSubmitFile(null) }}
            title="Submit your work"
            subtitle="Write text, paste a link, or upload a file"
            icon={<Send size={15} />}
            iconClassName="themed-chip"
            bodyClassName="space-y-3"
            footer={
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => { setShowSubmit(null); setSubmitContent(''); setSubmitFile(null) }}
                  className="text-sm font-medium text-slate-500 hover:text-slate-700 px-4 py-2 rounded-full hover:bg-slate-100 transition-colors"
                >Cancel</button>
                <button
                  onClick={() => handleSubmitWork(showSubmit!)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-white px-5 py-2 rounded-full bg-indigo-600 hover:bg-indigo-700 active:scale-[0.97] shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-50 disabled:shadow-none"
                  disabled={(!submitContent.trim() && !submitFile) || submittingWork}
                >
                  {submittingWork ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  {submittingWork ? 'Uploading…' : 'Submit'}
                </button>
              </div>
            }
          >
            <textarea
              value={submitContent}
              onChange={e => setSubmitContent(e.target.value)}
              placeholder="Type your answer or paste a link (https://...)…"
              rows={4}
              className="w-full border border-slate-200 rounded-2xl px-4 py-3 text-sm focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20 resize-none"
              autoFocus
            />
            <label className="flex items-center gap-3 p-3.5 border border-dashed border-slate-300 rounded-2xl cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/40 transition-colors bg-slate-50">
              <Upload size={18} className="text-slate-400 flex-shrink-0" />
              <span className="text-sm text-slate-600 flex-1">
                {submitFile ? submitFile.name : 'Or upload a file (image, document…)'}
              </span>
              {submitFile && (
                <span className="text-xs text-slate-600">{(submitFile.size / 1024 / 1024).toFixed(1)} MB</span>
              )}
              <input type="file" className="hidden" onChange={e => setSubmitFile(e.target.files?.[0] || null)} />
            </label>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* ── Tracking Modal ───────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showTracking && (
          <ModalShell
            onClose={() => setShowTracking(null)}
            size="2xl"
            title="Student progress"
            subtitle={trackingData.file?.title}
            icon={<Users size={15} />}
            iconClassName="themed-chip"
          >
              {trackingData.file && (
                <div className="flex flex-wrap gap-2 mb-4 text-xs">
                  {trackingData.file.requires_check ? (
                    <>
                      <span className="flex items-center gap-1"><Circle size={12} className="text-red-400" /> Not done</span>
                      <span className="flex items-center gap-1"><CircleDot size={12} className="text-amber-500" /> Partial</span>
                      <span className="flex items-center gap-1"><CheckCircle2 size={12} className="text-yellow-500" /> Checking</span>
                      <span className="flex items-center gap-1"><CheckCircle2 size={12} className="text-green-500" /> Completed</span>
                    </>
                  ) : (
                    <>
                      <span className="flex items-center gap-1"><Circle size={12} className="text-red-400" /> Not done</span>
                      <span className="flex items-center gap-1"><CircleDot size={12} className="text-amber-500" /> Partial</span>
                      <span className="flex items-center gap-1"><CheckCircle2 size={12} className="text-green-500" /> Completed</span>
                    </>
                  )}
                  <span className="text-slate-600 ml-auto">Click status to change</span>
                </div>
              )}

              {/* Until both the roster and this file's progress are in, every
                  row would read "Not done" — so they shimmer instead, and the
                  real rows grow from them (design language, "grow"). */}
              <SmoothHeight>
              {trackingLoading || !studentsLoaded ? (
                <StudentStatusRowsSkeleton
                  rows={skeletonRowCount(students.length || classroom.members.filter(m => m.role === 'student').length)}
                />
              ) : students.length === 0 ? (
                <p className="text-sm text-slate-600 text-center py-6 animate-fade-in">No students in this classroom</p>
              ) : (
                <div className="grid sm:grid-cols-2 sm:gap-x-3 animate-fade-in">
                  {students.map(member => {
                    const prog   = trackingData.progress.find(p => p.student_id === member.user_id)
                    const sub    = trackingData.submissions.find(s => s.student_id === member.user_id)
                    const status : FileStatus = (prog?.status as FileStatus) || 'not_done'
                    const isUpdating = trackingUpdating === member.user_id
                    const requiresCheck = trackingData.file?.requires_check || false

                    return (
                      <div key={member.user_id} className="flex items-center gap-1.5 px-1.5 py-1 border-b border-slate-50">
                        <Avatar avatarUrl={member.user.avatar_url} name={member.user.full_name} size={22} userId={member.user_id} />
                        <p className="flex-1 min-w-0 text-xs font-medium text-slate-700 break-words">
                          {member.user.full_name}
                          {sub && <span className="ml-1 text-slate-400 font-normal">· submitted</span>}
                        </p>
                        {sub && (
                          <button
                            onClick={() => setExpandedSub({ name: member.user.full_name, sub })}
                            className="p-1 rounded text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0"
                            title="View submission"
                          >
                            <Eye size={12} />
                          </button>
                        )}
                        <button
                          onClick={() => !isUpdating && handleTrackingStatusClick(
                            showTracking!, member.user_id, status, requiresCheck
                          )}
                          disabled={isUpdating}
                          className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition-all flex-shrink-0 [&_svg]:w-3 [&_svg]:h-3 ${STATUS_BG[status]} hover:opacity-80 disabled:opacity-50`}
                          title="Click to change status"
                        >
                          {isUpdating
                            ? <span className="w-2.5 h-2.5 border border-current border-t-transparent rounded-full animate-spin" />
                            : STATUS_ICON[status]
                          }
                          {STATUS_LABEL[status]}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              </SmoothHeight>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* ── Submission View Modal ────────────────────────────────────────────── */}
      <AnimatePresence>
        {expandedSub && (
          <ModalShell
            onClose={() => setExpandedSub(null)}
            zClass="z-[60]"
            title={expandedSub.name}
            subtitle={`Submitted ${new Date(expandedSub.sub.submitted_at).toLocaleString()}`}
            icon={<Eye size={15} />}
            iconClassName="bg-slate-100 text-slate-600"
            bodyClassName="space-y-3"
          >
              {expandedSub.sub.submission_type === 'text' && (
                <div className="bg-slate-50 rounded-xl p-4">
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{expandedSub.sub.content}</p>
                </div>
              )}
              {expandedSub.sub.submission_type === 'link' && (
                <a
                  href={safeHref(expandedSub.sub.content)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-4 py-3 bg-indigo-50 rounded-xl text-indigo-600 hover:bg-indigo-100 transition-colors text-sm font-medium"
                >
                  <ExternalLink size={14} />
                  {expandedSub.sub.content}
                </a>
              )}
              {expandedSub.sub.submission_type === 'file' && (() => {
                const url = expandedSub.sub.content
                const ext = (url.split('.').pop() || '').toLowerCase().split('?')[0]
                const isImg = IMAGE_EXTENSIONS.includes(ext)
                const isDoc = DOC_EXTENSIONS.includes(ext)
                if (isImg) {
                  return (
                    <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" className="block">
                      <img src={url} alt="Submitted file" className="w-full max-h-72 object-contain rounded-xl border border-slate-200 hover:opacity-90 transition-opacity" />
                    </a>
                  )
                }
                if (isDoc) {
                  return (
                    <div className="space-y-2">
                      <LoadingFrame
                        key={url}
                        src={`https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`}
                        className="w-full h-64 rounded-xl border border-slate-200"
                        title="Document preview"
                      />
                      <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-3 py-2 bg-slate-50 rounded-lg text-slate-600 hover:bg-slate-100 transition-colors text-xs font-medium">
                        <ExternalLink size={12} /> Open in new tab
                      </a>
                    </div>
                  )
                }
                return (
                  <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-4 py-3 bg-slate-50 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors text-sm font-medium">
                    <FileText size={14} /> Open submitted file
                  </a>
                )
              })()}
          </ModalShell>
        )}
      </AnimatePresence>

      {/* ── Classwork Creation Popup ─────────────────────────────────────────── */}
      <AnimatePresence>
        {showNewFile && (
          <ModalShell
            onClose={() => { setShowNewFile(null); resetNewFileForm() }}
            size="lg"
            title="New classwork"
            subtitle={folders.find(f => f.id === showNewFile)?.title}
            icon={<Plus size={16} />}
            iconClassName="themed-chip"
            bodyClassName="space-y-3 bg-slate-50/60 !py-3"
            footer={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setShowNewFile(null); resetNewFileForm() }}
                  className="px-4 py-2.5 rounded-full text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={e => handleCreateFile(e as unknown as React.FormEvent, showNewFile!)}
                  className="keep-round flex-1 inline-flex items-center justify-center gap-2 text-sm font-bold text-white px-5 py-2.5 rounded-full transition-all disabled:opacity-50 disabled:shadow-none hover:brightness-110 active:scale-[0.98] shadow-lg"
                  style={{ background: 'var(--page-primary-dark, #4338ca)' }}
                  disabled={!newFileTitle.trim() || uploadingFile}
                >
                  <Plus size={15} />
                  {uploadingFile ? 'Uploading…' : 'Add classwork'}
                </button>
              </div>
            }
          >
              <div>
                <FieldLabel>Title</FieldLabel>
                <input
                  type="text" value={newFileTitle}
                  onChange={e => setNewFileTitle(e.target.value)}
                  placeholder="e.g. Worksheet 3 — fractions"
                  className={INPUT_CLASS}
                  autoFocus
                />
              </div>
              <div>
                <FieldLabel hint="(optional)">Description</FieldLabel>
                <textarea
                  value={newFileDesc}
                  onChange={e => setNewFileDesc(e.target.value)}
                  placeholder="Extra instructions for students…" rows={2}
                  className={`${INPUT_CLASS} resize-none`}
                />
              </div>

              {/* Due date */}
              <div>
                <FieldLabel>Due date</FieldLabel>
                <input type="date" value={newFileDue}
                  onChange={e => { setNewFileDue(e.target.value); setNewFileDueError(false) }}
                  className={`${INPUT_CLASS} ${newFileDueError ? '!border-red-400 focus:!ring-red-500/10' : ''}`}
                  required
                />
                {newFileDueError && (
                  <span className="block text-[11px] text-red-600 font-semibold mt-1">Due date is required</span>
                )}
              </div>

              {/* Toggles */}
              <div>
                <FieldLabel>Requirements</FieldLabel>
                <div className="flex flex-wrap gap-2">
                  <ToggleCard
                    checked={newFileRequiresCheck}
                    onChange={setNewFileRequiresCheck}
                    icon={<ShieldCheck size={16} />}
                    label="Needs staff check"
                    description="Staff confirm before it counts as done"
                    activeClass="border-emerald-400 bg-emerald-50/70"
                  />
                  <ToggleCard
                    checked={newFileRequiresSubmission}
                    onChange={setNewFileRequiresSubmission}
                    icon={<Send size={16} />}
                    label="Needs submission"
                    description="Students attach a note or file"
                  />
                </div>
              </div>

              {/* Edu Points */}
              <PointsPicker
                value={newFileEduPoints}
                custom={newFileEduPoints > 5 ? String(newFileEduPoints) : ''}
                onPreset={n => setNewFileEduPoints(n)}
                onCustom={v => setNewFileEduPoints(Math.max(0, Math.min(999, Math.round(Number(v) || 0))))}
              />

              {/* Attachment */}
              <div>
                <FieldLabel icon={<Paperclip size={12} />} hint="(optional)">Attachment</FieldLabel>
                {newFileAttachmentMode === 'none' ? (
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewFileAttachmentMode('youtube')}
                      className="flex flex-col items-center justify-center gap-0.5 py-2 border border-dashed border-slate-200 bg-white rounded-lg text-[10px] font-semibold text-slate-600 hover:border-red-400 hover:text-red-600 transition-colors"
                    >
                      <Youtube size={14} /> YouTube
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewFileAttachmentMode('link')}
                      className="flex flex-col items-center justify-center gap-0.5 py-2 border border-dashed border-slate-200 bg-white rounded-lg text-[10px] font-semibold text-slate-600 hover:border-blue-400 hover:text-blue-600 transition-colors"
                    >
                      <Link2 size={14} /> Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewFileAttachmentMode('upload')}
                      className="flex flex-col items-center justify-center gap-0.5 py-2 border border-dashed border-slate-200 bg-white rounded-lg text-[10px] font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-600 transition-colors"
                    >
                      <Upload size={14} /> Doc / Image
                    </button>
                  </div>
                ) : newFileAttachmentMode === 'youtube' ? (
                  <div className="flex items-center gap-2">
                    <Youtube size={15} className="text-red-500 flex-shrink-0" />
                    <input
                      type="url" value={newFileYoutubeUrl}
                      onChange={e => setNewFileYoutubeUrl(e.target.value)}
                      placeholder="https://youtube.com/watch?v=..."
                      className={`flex-1 ${INPUT_CLASS}`}
                    />
                    <button type="button" onClick={() => { setNewFileAttachmentMode('none'); setNewFileYoutubeUrl('') }} className="p-1.5 text-slate-500 hover:text-rose-600 flex-shrink-0">
                      <X size={15} />
                    </button>
                  </div>
                ) : newFileAttachmentMode === 'link' ? (
                  <div className="flex items-center gap-2">
                    <Link2 size={15} className="text-blue-500 flex-shrink-0" />
                    <input
                      type="url" value={newFileLinkUrl}
                      onChange={e => setNewFileLinkUrl(e.target.value)}
                      placeholder="https://example.com/resource"
                      className={`flex-1 ${INPUT_CLASS}`}
                    />
                    <button type="button" onClick={() => { setNewFileAttachmentMode('none'); setNewFileLinkUrl('') }} className="p-1.5 text-slate-500 hover:text-rose-600 flex-shrink-0">
                      <X size={15} />
                    </button>
                  </div>
                ) : (
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      onChange={e => setNewFileUpload(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                    {newFileUpload ? (
                      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                        <FileText size={15} className="text-indigo-500 flex-shrink-0" />
                        <span className="flex-1 min-w-0 text-sm font-medium text-indigo-700 break-words">{newFileUpload.name}</span>
                        <button type="button" onClick={() => { setNewFileUpload(null); setNewFileAttachmentMode('none') }} className="p-1 text-slate-500 hover:text-rose-600 flex-shrink-0">
                          <X size={15} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-slate-200 bg-white rounded-lg text-xs font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-600 transition-colors"
                        >
                          <Upload size={15} />
                          {uploadingFile ? 'Uploading…' : 'Choose file (max 20 MB)'}
                        </button>
                        <button type="button" onClick={() => setNewFileAttachmentMode('none')} className="p-2 text-slate-500 hover:text-rose-600 flex-shrink-0">
                          <X size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

          </ModalShell>
        )}
      </AnimatePresence>

      {/* ── YouTube Video Modal ──────────────────────────────────────────────── */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {videoUrl && (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85"
              onClick={() => setVideoUrl(null)}
            >
              <div className="relative w-full max-w-4xl" onClick={e => e.stopPropagation()}>
                <button onClick={() => setVideoUrl(null)} className="absolute -top-10 right-0 text-white/80 hover:text-white transition-colors">
                  <X size={24} />
                </button>
                <div className="aspect-video w-full rounded-xl overflow-hidden shadow-2xl">
                  <iframe
                    src={videoUrl}
                    className="w-full h-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* ── Image Lightbox ───────────────────────────────────────────────── */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {imageUrl && (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85"
              onClick={() => setImageUrl(null)}
            >
              <div className="relative max-w-4xl w-full" onClick={e => e.stopPropagation()}>
                <button onClick={() => setImageUrl(null)} className="absolute -top-10 right-0 text-white/80 hover:text-white transition-colors">
                  <X size={24} />
                </button>
                <img src={imageUrl} alt="Attachment" className="w-full max-h-[80vh] object-contain rounded-xl shadow-2xl" />
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* ── Document Viewer ──────────────────────────────────────────────────── */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {docViewerUrl && (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] flex flex-col bg-black/90"
              onClick={() => setDocViewerUrl(null)}
            >
              <div className="flex items-center justify-between px-4 py-3 flex-shrink-0" onClick={e => e.stopPropagation()}>
                <p className="text-white/70 text-sm">Document</p>
                <button onClick={() => setDocViewerUrl(null)} className="text-white/80 hover:text-white transition-colors p-1">
                  <X size={22} />
                </button>
              </div>
              <div className="flex-1 px-4 pb-4" onClick={e => e.stopPropagation()}>
                <LoadingFrame
                  key={docViewerUrl}
                  src={docViewerUrl}
                  className="w-full h-full rounded-xl shadow-2xl bg-white"
                  title="Document"
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  )
}
