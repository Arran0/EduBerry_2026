/**
 * @vitest-environment jsdom
 *
 * A pop-up with a form keeps what was typed: an outside click never closes it,
 * and Escape, the drag down and the close button ask "Discard your changes?"
 * once something has been changed. Read-only pop-ups still close on an outside
 * click.
 */
import React from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react'
import { MotionGlobalConfig } from 'framer-motion'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ModalShell from '@/components/ui/ModalShell'
import { guardBackdrop } from '@/lib/modalGuard'
import { useDiscardGuard } from '@/components/ui/DiscardPrompt'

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

const render = (ui: React.ReactElement) => act(() => root.render(ui))
const backdrop = () => document.querySelector('.modal-portal > div') as HTMLElement
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const escape = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
const closeButton = () => document.querySelector('[aria-label="Close"]') as HTMLElement
const prompt = () => document.querySelector('[role="alertdialog"]')
const type = (el: HTMLInputElement, value: string) => act(() => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const button = (label: string) =>
  [...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === label) as HTMLElement

function formShell(onClose: () => void, props: Partial<React.ComponentProps<typeof ModalShell>> = {}) {
  render(<ModalShell title="Edit" onClose={onClose} {...props}><input aria-label="Name" /></ModalShell>)
}

describe('ModalShell with a form', () => {
  it('ignores a click on the backdrop', () => {
    const onClose = vi.fn(); formShell(onClose)
    click(backdrop())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Escape and the close button when nothing was changed', () => {
    const onClose = vi.fn(); formShell(onClose)
    escape(); expect(onClose).toHaveBeenCalledTimes(1)
    click(closeButton()); expect(onClose).toHaveBeenCalledTimes(2)
    expect(prompt()).toBeNull()
  })

  it('asks before closing by Escape once something was typed', () => {
    const onClose = vi.fn(); formShell(onClose)
    type(document.querySelector('input')!, 'Asha')
    escape()
    expect(prompt()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('asks before closing by the close button once something was typed', () => {
    const onClose = vi.fn(); formShell(onClose)
    type(document.querySelector('input')!, 'Asha')
    click(closeButton())
    expect(prompt()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps editing when asked, and discards when confirmed', () => {
    const onClose = vi.fn(); formShell(onClose)
    type(document.querySelector('input')!, 'Asha')
    click(closeButton())
    click(button('Keep editing'))
    expect(prompt()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    click(closeButton())
    click(button('Discard'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape on the prompt goes back to editing instead of closing', () => {
    const onClose = vi.fn(); formShell(onClose)
    type(document.querySelector('input')!, 'Asha')
    escape(); escape()
    expect(prompt()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('still ignores the backdrop after typing', () => {
    const onClose = vi.fn(); formShell(onClose)
    type(document.querySelector('input')!, 'Asha')
    click(backdrop())
    expect(onClose).not.toHaveBeenCalled()
    expect(prompt()).toBeNull()
  })

  it('treats typing in a search box as not a change', () => {
    const onClose = vi.fn()
    render(<ModalShell title="Pick" onClose={onClose}><input type="search" aria-label="Find" /></ModalShell>)
    type(document.querySelector('input')!, 'ab')
    click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('obeys the dirty prop over its own count', () => {
    const onClose = vi.fn(); formShell(onClose, { dirty: true })
    escape()
    expect(prompt()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('obeys form={false} on a pop-up with a field', () => {
    const onClose = vi.fn(); formShell(onClose, { form: false })
    click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ModalShell that is read-only', () => {
  it('closes on a backdrop click, Escape and the close button, with no prompt', () => {
    const onClose = vi.fn()
    render(<ModalShell title="Details" onClose={onClose}><p>Read me</p></ModalShell>)
    click(backdrop()); expect(onClose).toHaveBeenCalledTimes(1)
    escape(); expect(onClose).toHaveBeenCalledTimes(2)
    click(closeButton()); expect(onClose).toHaveBeenCalledTimes(3)
    expect(prompt()).toBeNull()
  })

  it('form={true} stops the backdrop closing it', () => {
    const onClose = vi.fn()
    render(<ModalShell title="Details" form onClose={onClose}><p>Read me</p></ModalShell>)
    click(backdrop())
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('guardBackdrop (hand-rolled pop-ups)', () => {
  function Hand({ onClose, withField }: { onClose: () => void; withField: boolean }) {
    return (
      <div data-testid="pop">
        <div data-testid="scrim" className="fixed inset-0" onClick={guardBackdrop(onClose)} />
        <div>{withField ? <input /> : <p>Details</p>}</div>
      </div>
    )
  }
  it('ignores the backdrop when the pop-up holds a form', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} withField />)
    click(document.querySelector('[data-testid=scrim]')!)
    expect(onClose).not.toHaveBeenCalled()
  })
  it('closes a read-only pop-up', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} withField={false} />)
    click(document.querySelector('[data-testid=scrim]')!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('useDiscardGuard (the close button of a hand-rolled pop-up)', () => {
  function Hand({ onClose, open = true, dirty }: { onClose: () => void; open?: boolean; dirty?: boolean }) {
    const guard = useDiscardGuard(onClose, { open, dirty })
    if (!open) return null
    return (
      <div className="fixed inset-0" onClick={guardBackdrop(guard.requestClose)}>
        <div onClick={e => e.stopPropagation()} {...guard.trackEdits}>
          <button aria-label="Close" onClick={guard.requestClose}>x</button>
          <input aria-label="Name" />
          <input type="search" aria-label="Find" />
        </div>
        {guard.prompt}
      </div>
    )
  }
  const field = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement

  it('closes at once when nothing was typed', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} />)
    click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(prompt()).toBeNull()
  })

  it('asks once something was typed: keep editing, then discard', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} />)
    type(field('Name'), 'Asha')
    click(closeButton())
    expect(prompt()).not.toBeNull()
    click(button('Keep editing'))
    expect(prompt()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    click(closeButton())
    click(button('Discard'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a click on the prompt never reaches the backdrop', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} />)
    type(field('Name'), 'Asha')
    click(closeButton())
    click(prompt()!)
    expect(onClose).not.toHaveBeenCalled()
    expect(prompt()).not.toBeNull()
  })

  it('does not count a search box', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} />)
    type(field('Find'), 'ab')
    click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('dirty={false} (saved) closes without asking', () => {
    const onClose = vi.fn(); render(<Hand onClose={onClose} dirty={false} />)
    type(field('Name'), 'Asha')
    click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('starts unchanged each time it opens again', () => {
    const onClose = vi.fn()
    render(<Hand onClose={onClose} />)
    type(field('Name'), 'Asha')
    render(<Hand onClose={onClose} open={false} />)
    render(<Hand onClose={onClose} />)
    click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(prompt()).toBeNull()
  })
})
