'use client'

import React from 'react'
import { AlarmClock, AlertTriangle } from 'lucide-react'
import { LATE_NOTICE_HOURS, describeNotice, isLateApplication, noticeHours } from '@/lib/leave'

/**
 * The applicant's warning, shown in the form while the chosen start date is
 * less than a day away. It does not stop them: an urgent leave still has to be
 * asked for, but they should know it will reach their approver marked Late.
 */
export function LateNoticeWarning({ startDate }: { startDate: string }) {
  if (!isLateApplication(startDate)) return null
  const hours = noticeHours(startDate)
  const when = hours <= -24
    ? 'That day has already passed'
    : hours <= 0 ? 'This starts today'
    : hours < 1 ? 'This starts in less than an hour'
      : `This starts in ${Math.floor(hours)} hour${Math.floor(hours) === 1 ? '' : 's'}`
  return (
    <div role="alert" className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
      <AlertTriangle size={14} className="flex-shrink-0 mt-px text-amber-600" />
      <p className="leading-snug">
        <span className="font-semibold">Less than {LATE_NOTICE_HOURS} hours&apos; notice.</span>{' '}
        {when}. You can still send it, but your approver will see it marked Late.
      </p>
    </div>
  )
}

/**
 * The approver's tag on an application that was sent less than a day before it
 * started. `detail` spells out how much notice it gave, for the opened card.
 */
export function LateTag({ startDate, sentAt, detail = false }: { startDate: string; sentAt: string; detail?: boolean }) {
  if (!isLateApplication(startDate, sentAt)) return null
  const notice = `sent ${describeNotice(startDate, sentAt)} (less than ${LATE_NOTICE_HOURS} hours' notice)`
  if (detail) {
    return (
      <p className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
        <AlarmClock size={12} className="flex-shrink-0" />
        Late: {notice}
      </p>
    )
  }
  return (
    <span
      title={`Late: ${notice}`}
      aria-label={`Late: ${notice}`}
      className="flex items-center gap-0.5 flex-shrink-0 px-1.5 py-[1px] rounded-full text-[10px] font-semibold border bg-rose-50 text-rose-700 border-rose-200"
    >
      <AlarmClock size={9} />
      Late
    </span>
  )
}
