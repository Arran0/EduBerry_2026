/**
 * @vitest-environment jsdom
 *
 * The timetable slot pop-up ("pop-ups keep your work"): showing a
 * cell's lesson is read-only and closes on an outside click; once "Edit" opens
 * the lesson form it is a form, which an outside click never closes, and a
 * changed pick (the pickers are buttons, not fields) asks before closing.
 */
import React from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react'
import { MotionGlobalConfig } from 'framer-motion'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import SlotDetailsModal from '@/components/timetable/SlotDetailsModal'
import type { PlacedEntry, PeriodSlot, Subject } from '@/lib/timetable'
import type { UserProfile } from '@/lib/supabase'

MotionGlobalConfig.skipAnimations = true
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  act(() => { root = createRoot(container) })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const slot = { id: 's1', config_id: 'c1', group_id: null, position: 4, label: 'Period 4', start_time: '11:10', end_time: '11:55' } as unknown as PeriodSlot
const subjects = [
  { id: 'sci', name: 'Science', code: null, color: null },
  { id: 'mat', name: 'Maths', code: null, color: null },
] as unknown as Subject[]
const teachers = [{ id: 't4', full_name: 'Teacher4', role: 'teacher' }] as unknown as UserProfile[]
const entry: PlacedEntry = { homeroomId: 'h1', day: 'monday', slotId: 's1', subjectId: 'sci', teacherId: 't4', teacherIds: ['t4'], roomId: null, isLocked: false }

function renderSlot(onClose: () => void) {
  act(() => root.render(
    <SlotDetailsModal
      target={{ homeroomId: 'h1', homeroomName: '6A', day: 'monday', slot }}
      entries={[entry]}
      subjects={subjects}
      teachers={teachers}
      rooms={[]}
      onClose={onClose}
      onTogglePin={() => {}}
      onSave={() => {}}
      onClear={() => {}}
    />,
  ))
}

const backdrop = () => document.querySelector('.modal-portal > div') as HTMLElement
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const escape = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
const buttonNamed = (name: string) =>
  [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name) as HTMLElement
const prompt = () => document.querySelector('[role="alertdialog"]')

describe('the timetable slot pop-up', () => {
  it('closes on an outside click while it only shows the lesson', () => {
    const onClose = vi.fn(); renderSlot(onClose)
    click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('ignores an outside click once the lesson form is open', () => {
    const onClose = vi.fn(); renderSlot(onClose)
    click(buttonNamed('Edit'))
    expect(document.body.textContent).toContain('Edit the weekly lesson')
    click(backdrop())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes the unchanged form on Escape without asking', () => {
    const onClose = vi.fn(); renderSlot(onClose)
    click(buttonNamed('Edit'))
    escape()
    expect(prompt()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks before closing once a pick was changed', () => {
    const onClose = vi.fn(); renderSlot(onClose)
    click(buttonNamed('Edit'))
    // Take Teacher4 off the lesson: the chip's remove button.
    const chip = [...document.querySelectorAll('button')].find(b => /remove/i.test(b.getAttribute('aria-label') ?? '') && /Teacher4/.test(b.closest('span,div')?.textContent ?? ''))
      ?? [...document.querySelectorAll('span, div')].filter(e => e.textContent?.startsWith('Teacher4')).map(e => e.querySelector('button')).find(Boolean)
    expect(chip).toBeTruthy()
    click(chip!)
    escape()
    expect(prompt()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})
