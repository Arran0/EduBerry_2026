import { describe, expect, it } from 'vitest'
import { compareRollNo, orderMembers, roleGroupLabel, type OrderedMember } from './memberOrder'

const names = (list: OrderedMember[]) => list.map(m => m.name)

describe('roll numbers', () => {
  it('sort the way a register reads them', () => {
    const rolls = ['10', '2', '07', '12A', '12', '1']
    expect([...rolls].sort(compareRollNo)).toEqual(['1', '2', '07', '10', '12', '12A'])
  })

  it('put students without one after those with one', () => {
    expect(compareRollNo('5', null)).toBeLessThan(0)
    expect(compareRollNo('  ', '3')).toBeGreaterThan(0)
    expect(compareRollNo(null, undefined)).toBe(0)
  })
})

describe('member lists', () => {
  const members: OrderedMember[] = [
    { role: 'teacher', name: 'Vani' },
    { role: 'student', name: 'Zara', rollNo: '2' },
    { role: 'smartboard', name: 'Board 6A' },
    { role: 'student', name: 'Arun', rollNo: null },
    { role: 'coordinator', name: 'Kumar' },
    { role: 'student', name: 'Meena', rollNo: '10' },
    { role: 'teacher', name: 'Anand' },
    { role: 'student', name: 'Bala' },
    { role: 'librarian', name: 'Latha' },
  ]

  it('list students first: by roll number, then the rest by name', () => {
    const { students } = orderMembers(members, m => m)
    expect(names(students)).toEqual(['Zara', 'Meena', 'Arun', 'Bala'])
  })

  it('group every other role in a fixed order, each labelled and sorted by name', () => {
    const { others } = orderMembers(members, m => m)
    expect(others.map(g => [g.label, names(g.members)])).toEqual([
      ['Teachers', ['Anand', 'Vani']],
      ['Coordinators', ['Kumar']],
      ['Smart boards', ['Board 6A']],
      ['Librarians', ['Latha']],
    ])
  })

  it('work on any member shape through describe', () => {
    const rows = [{ id: 'a', who: 'teacher' }, { id: 'b', who: 'student' }]
    const { students, others } = orderMembers(rows, r => ({ role: r.who, name: r.id }))
    expect(students.map(r => r.id)).toEqual(['b'])
    expect(others[0]!.members.map(r => r.id)).toEqual(['a'])
  })

  it('label roles it has no name for', () => {
    expect(roleGroupLabel('librarian')).toBe('Librarians')
    expect(roleGroupLabel('admin')).toBe('Admins')
  })
})
