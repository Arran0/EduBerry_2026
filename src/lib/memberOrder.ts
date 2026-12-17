// How every classroom and homeroom member list is ordered: students first, by
// roll number where they have one and otherwise by name, then everyone else
// grouped by role (teachers, coordinators, smart boards and the rest), each
// group under its own label.

export interface OrderedMember {
  /** The person's profile role: 'student', 'teacher', 'smartboard' … */
  role: string
  name: string
  /** student_details.roll_no, free text ("7", "07", "12A"); null when unset. */
  rollNo?: string | null
}

export interface MemberGroup<T> {
  role: string
  label: string
  members: T[]
}

const ROLE_ORDER = ['teacher', 'coordinator', 'principal', 'admin', 'smartboard']

const ROLE_LABELS: Record<string, string> = {
  teacher: 'Teachers',
  coordinator: 'Coordinators',
  principal: 'Principals',
  admin: 'Admins',
  smartboard: 'Smart boards',
  driver: 'Drivers',
  student: 'Students',
}

export function roleGroupLabel(role: string): string {
  if (ROLE_LABELS[role]) return ROLE_LABELS[role]
  const words = role.replace(/_/g, ' ').trim()
  return words ? `${words[0].toUpperCase()}${words.slice(1)}s` : 'Others'
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** Roll numbers in the order a register reads them: "2" before "10", "07"
 *  next to "7", "12A" after "12". Blank counts as none. */
export function compareRollNo(a: string | null | undefined, b: string | null | undefined): number {
  const x = a?.trim() || null
  const y = b?.trim() || null
  if (x && y) return collator.compare(x, y)
  if (x) return -1
  if (y) return 1
  return 0
}

/** Students with a roll number first, in roll order; then those without, by
 *  name. Name breaks a tie between equal roll numbers. */
export function compareStudents(a: OrderedMember, b: OrderedMember): number {
  return compareRollNo(a.rollNo, b.rollNo) || collator.compare(a.name, b.name)
}

/** Splits a member list into the students (sorted) and the other roles, each
 *  group sorted by name and the groups in a fixed order. */
export function orderMembers<T>(members: T[], describe: (m: T) => OrderedMember): {
  students: T[]
  others: MemberGroup<T>[]
} {
  const described = members.map(m => ({ m, d: describe(m) }))
  const students = described
    .filter(x => x.d.role === 'student')
    .sort((a, b) => compareStudents(a.d, b.d))
    .map(x => x.m)

  const byRole = new Map<string, { m: T; d: OrderedMember }[]>()
  for (const x of described) {
    if (x.d.role === 'student') continue
    const list = byRole.get(x.d.role) ?? []
    list.push(x)
    byRole.set(x.d.role, list)
  }
  const rank = (role: string) => {
    const i = ROLE_ORDER.indexOf(role)
    return i === -1 ? ROLE_ORDER.length : i
  }
  const others = [...byRole.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([role, list]) => ({
      role,
      label: roleGroupLabel(role),
      members: list.sort((a, b) => collator.compare(a.d.name, b.d.name)).map(x => x.m),
    }))

  return { students, others }
}
