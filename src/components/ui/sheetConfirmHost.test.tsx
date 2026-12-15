/**
 * @vitest-environment jsdom
 *
 * The classroom page renders a ProtectedLayout in its Suspense fallback and
 * another around the page itself, so two confirm hosts overlap for a moment.
 * The fallback's host used to clear the shared hook as it left, and from then
 * on askConfirm fell back to the browser's own confirm box on that page.
 */
import React from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react'
import { MotionGlobalConfig } from 'framer-motion'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { SheetConfirmHost, askConfirm } from './sheet'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
MotionGlobalConfig.skipAnimations = true

const roots: Root[] = []
function mount(ui: React.ReactElement): Root {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => root.render(ui))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('SheetConfirmHost', () => {
  it('keeps answering after an earlier host unmounts', async () => {
    const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fallback = mount(<SheetConfirmHost />)
    mount(<SheetConfirmHost />)
    act(() => fallback.unmount())

    let answered: Promise<boolean> | undefined
    act(() => { answered = askConfirm({ title: 'Remove “FA -3” from the suggestions?', danger: true }) })

    expect(nativeConfirm).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Remove “FA -3” from the suggestions?')
    const confirm = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Delete'))
    expect(confirm).toBeDefined()
    act(() => confirm!.click())
    await expect(answered).resolves.toBe(true)
  })

  it('falls back to the browser only when no host is mounted', async () => {
    const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await expect(askConfirm({ title: 'Anything' })).resolves.toBe(true)
    expect(nativeConfirm).toHaveBeenCalledOnce()
  })
})
