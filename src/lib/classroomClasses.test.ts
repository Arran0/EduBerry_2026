import { describe, it, expect } from 'vitest'
import {
  classKey, parseClassKey, classKeyLabel, parseClassList,
  classroomClassKeys, classroomTeaches, classroomTeachesFilter,
} from './classroomClasses'

describe('classKey', () => {
  it('upper-cases and trims the section', () => {
    expect(classKey(10, ' a ')).toBe('10-A')
  })
  it('keeps a pre-primary grade negative and readable back', () => {
    expect(classKey(-2, 'B')).toBe('-2-B')
    expect(parseClassKey('-2-B')).toEqual({ grade: -2, section: 'B' })
  })
  it('refuses what is not a key', () => {
    expect(parseClassKey('10A')).toBeNull()
    expect(parseClassKey('10-a')).toBeNull()
  })
})

describe('classKeyLabel', () => {
  it('reads like the class', () => {
    expect(classKeyLabel('2-B')).toBe('2B')
    expect(classKeyLabel('-2-A')).toBe('LKG A')
  })
})

describe('parseClassList', () => {
  it('reads the ways a class gets typed', () => {
    expect(parseClassList('2B, 2-c; 2 D\nLKG A, ukgb').keys).toEqual(['2-B', '2-C', '2-D', '-2-A', '-1-B'])
  })
  it('drops repeats and reports what it could not read', () => {
    expect(parseClassList('2B, 2b, 13C, B, 7')).toEqual({ keys: ['2-B'], bad: ['13C', 'B', '7'] })
  })
  it('reads nothing from nothing', () => {
    expect(parseClassList(' , ')).toEqual({ keys: [], bad: [] })
  })
})

describe('classroomClassKeys', () => {
  it('puts the main class first and does not repeat it', () => {
    expect(classroomClassKeys({ grade: 2, section: 'a', extra_classes: ['2-B', '2-A', '2-C'] }))
      .toEqual(['2-A', '2-B', '2-C'])
  })
  it('has no main class without both a grade and a section', () => {
    expect(classroomClassKeys({ grade: null, section: null, extra_classes: ['10-A'] })).toEqual(['10-A'])
    expect(classroomClassKeys({ grade: 10, section: ' ' })).toEqual([])
  })
  it('knows which classes it teaches', () => {
    const computer = { grade: 2, section: 'A', extra_classes: ['2-B', '2-C', '2-D'] }
    expect(classroomTeaches(computer, 2, 'c')).toBe(true)
    expect(classroomTeaches(computer, 3, 'A')).toBe(false)
  })
})

describe('classroomTeachesFilter', () => {
  it('matches the main class or an extra one', () => {
    expect(classroomTeachesFilter(2, 'c')).toBe('and(grade.eq.2,section.ilike.C),extra_classes.cs.{2-C}')
  })
})
