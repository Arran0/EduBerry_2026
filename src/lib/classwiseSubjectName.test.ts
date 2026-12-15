import { describe, it, expect } from 'vitest'
import { classwiseSubjectName } from './classrooms'

// A classroom with no subject used to be left out of the class-wide matrix
// altogether, while the student's own card (which goes by membership) still
// showed its marks — Computer 2A–2D in the pilot. It now gets a column, named
// from its title.
describe('classwiseSubjectName', () => {
  it('uses the subject when the classroom has one', () => {
    expect(classwiseSubjectName({ title: 'HINDI 2A', subject: 'Hindi (Course A)' }, 2, 'A'))
      .toBe('Hindi (Course A)')
  })

  it('names a subject-less classroom from its title, without the grade-section', () => {
    expect(classwiseSubjectName({ title: 'Computer 2A', subject: null }, 2, 'A')).toBe('Computer')
    expect(classwiseSubjectName({ title: 'Value Education 2D', subject: null }, 2, 'D')).toBe('Value Education')
    expect(classwiseSubjectName({ title: 'MATHS 1 B', subject: null }, 1, 'B')).toBe('MATHS')
    expect(classwiseSubjectName({ title: 'Computer - 2-a', subject: null }, 2, 'A')).toBe('Computer')
  })

  it('treats a blank subject as no subject', () => {
    expect(classwiseSubjectName({ title: 'Computer 2C', subject: '  ' }, 2, 'C')).toBe('Computer')
  })

  it('does not strip a grade that is only the end of a longer number', () => {
    expect(classwiseSubjectName({ title: 'Computer 12A', subject: null }, 2, 'A')).toBe('Computer 12A')
  })

  it('keeps the whole title when that is all there is', () => {
    expect(classwiseSubjectName({ title: '2A', subject: null }, 2, 'A')).toBe('2A')
    expect(classwiseSubjectName({ title: 'Reasoning', subject: null }, 2, 'A')).toBe('Reasoning')
  })
})
