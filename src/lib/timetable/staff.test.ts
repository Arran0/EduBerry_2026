import { describe, expect, it } from 'vitest'
import { mergeTimetableStaff, staffMeta, SUPPORT_STAFF_LABEL } from './staff'
import type { SupportStaff } from '../supportStaff'
import type { UserProfile } from '../supabase'

const profile = (id: string, full_name: string): UserProfile =>
  ({ id, full_name, email: `${id}@school.test`, role: 'teacher', created_at: '', updated_at: '' }) as UserProfile
const support = (id: string, full_name: string, is_active = true): SupportStaff =>
  ({ id, full_name, is_active, attendance_hidden: false, resigned_at: null }) as SupportStaff

describe('mergeTimetableStaff', () => {
  it('lists profiles and active support staff together, by name', () => {
    const merged = mergeTimetableStaff(
      [profile('t1', 'Zara'), profile('t2', 'Anil')],
      [support('s1', 'Meena'), support('s2', 'Old coach', false)],
    )
    expect(merged.map((t) => t.full_name)).toEqual(['Anil', 'Meena', 'Zara'])
    expect(merged.find((t) => t.id === 's1')).toMatchObject({ is_support_staff: true, email: '', display_role: SUPPORT_STAFF_LABEL })
  })

  it('lets an active support staff row win over a profile with the same id', () => {
    const merged = mergeTimetableStaff([profile('x', 'Ravi (old login)')], [support('x', 'Ravi')])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ id: 'x', full_name: 'Ravi', is_support_staff: true })
  })
})

describe('staffMeta', () => {
  it('is the email for staff and "Support staff" for support staff', () => {
    const [anil, meena] = mergeTimetableStaff([profile('t2', 'Anil')], [support('s1', 'Meena')])
    expect(staffMeta(anil)).toBe('t2@school.test')
    expect(staffMeta(meena)).toBe(SUPPORT_STAFF_LABEL)
    expect(staffMeta(null)).toBeUndefined()
  })
})
