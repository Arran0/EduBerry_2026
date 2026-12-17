'use client'

import React, { useMemo } from 'react'
import { orderMembers, type OrderedMember } from '@/lib/memberOrder'

interface GroupedMemberListProps<T> {
  members: T[]
  describe: (m: T) => OrderedMember
  keyOf: (m: T) => string
  renderRow: (m: T) => React.ReactNode
  /** Classes for the role headings, so each screen keeps its own look. */
  headingClassName?: string
}

/** A classroom's or homeroom's members: students first (roll number, then
 *  name), a divider, then each other role under its own heading. */
export default function GroupedMemberList<T>({
  members, describe, keyOf, renderRow,
  headingClassName = 'px-2 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#71717A]',
}: GroupedMemberListProps<T>) {
  const { students, others } = useMemo(() => orderMembers(members, describe), [members, describe])

  return (
    <>
      {students.length > 0 && others.length > 0 && (
        <p className={headingClassName}>Students · {students.length}</p>
      )}
      {students.map(m => <React.Fragment key={keyOf(m)}>{renderRow(m)}</React.Fragment>)}
      {others.length > 0 && students.length > 0 && (
        <div role="separator" className="my-2 border-t border-[#D4D4D8]" />
      )}
      {others.map(group => (
        <div key={group.role} role="group" aria-label={group.label}>
          <p className={headingClassName}>{group.label} · {group.members.length}</p>
          {group.members.map(m => <React.Fragment key={keyOf(m)}>{renderRow(m)}</React.Fragment>)}
        </div>
      ))}
    </>
  )
}
