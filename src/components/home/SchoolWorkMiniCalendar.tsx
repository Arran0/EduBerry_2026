'use client'

import React, { useState, useEffect, useCallback, useMemo } from 'react'
import {
  ClassroomWithDetails, FileStatus, fetchClassroomFilesBatch, fetchProgressForStudent,
} from '@/lib/classrooms'
import { fetchStudentHomeroomTasks } from '@/lib/smartboard'
import { fetchStudentCalendarExams } from '@/lib/exam'
import { useReportContent } from './useReportContent'
import MiniWeekCalendar, { MiniCalendarItem, addDays, formatDateKey, getWeekStart } from './MiniWeekCalendar'

interface DatedItem extends MiniCalendarItem {
  dueDate: string
}

interface SchoolWorkMiniCalendarProps {
  userId: string
  classrooms: ClassroomWithDetails[]
  onOpenDay?: (dateKey: string) => void
  fill?: boolean
  /** Reports, once loaded, whether the week has any work in it. */
  onContent?: (has: boolean) => void
}

/** Compact week-at-a-glance school work calendar for the home card carousel.
 *  See SchoolWorkManager for the full academics-page version this links out to. */
export default function SchoolWorkMiniCalendar({ userId, classrooms, onOpenDay, fill, onContent }: SchoolWorkMiniCalendarProps) {
  const [items, setItems] = useState<DatedItem[]>([])
  const [loading, setLoading] = useState(true)
  const weekStart = useMemo(() => getWeekStart(new Date()), [])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const fmt = (d: Date) => formatDateKey(d)
      const rangeStart = fmt(addDays(weekStart, -1))
      const rangeEnd = fmt(addDays(weekStart, 7))

      // Online exams are set to homerooms, not classrooms, so a student with no
      // classroom can still have one this week.
      const examsLoading = fetchStudentCalendarExams(userId)
      const files = classrooms.length > 0
        ? await fetchClassroomFilesBatch(classrooms.map(c => c.id), { startDate: rangeStart, endDate: rangeEnd })
        : []
      const dated = files.filter(f => f.due_date)
      const progress = dated.length > 0 ? await fetchProgressForStudent(userId, dated.map(f => f.id)) : []
      const progressMap = new Map<string, FileStatus>(progress.map(p => [p.file_id, p.status]))
      const fileItems: DatedItem[] = dated.map(f => ({
        id: f.id,
        title: f.title,
        dueDate: f.due_date as string,
        done: progressMap.get(f.id) === 'completed',
      }))

      const homework = await fetchStudentHomeroomTasks(userId, rangeStart, rangeEnd)
      const hwItems: DatedItem[] = homework
        .filter(t => t.due_date)
        .map(t => ({
          id: t.id,
          title: t.title,
          dueDate: t.due_date as string,
          done: t.my_status === 'checked' || (t.my_status === 'done' && !t.require_check),
        }))

      // An exam is done only once the student hands it in.
      const examItems: DatedItem[] = (await examsLoading)
        .filter(e => e.dueAt)
        .map(e => ({ id: e.id, title: e.title, dueDate: fmt(new Date(e.dueAt as string)), done: e.done }))
        .filter(e => e.dueDate >= rangeStart && e.dueDate <= rangeEnd)

      setItems([...fileItems, ...hwItems, ...examItems])
    } catch (err) {
      console.error('Failed to load school work for home calendar:', err)
      setItems([])
    }
    setLoading(false)
  }, [classrooms, userId, weekStart])

  useEffect(() => { loadData() }, [loadData])
  useReportContent(loading, items.length > 0, onContent)

  const itemsByDay = useMemo(() => {
    const map = new Map<string, MiniCalendarItem[]>()
    for (const item of items) {
      if (!map.has(item.dueDate)) map.set(item.dueDate, [])
      map.get(item.dueDate)!.push(item)
    }
    return map
  }, [items])

  return <MiniWeekCalendar itemsByDay={itemsByDay} loading={loading} accent="violet" onOpenDay={onOpenDay} fill={fill} />
}
