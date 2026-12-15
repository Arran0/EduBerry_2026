/**
 * @vitest-environment jsdom
 *
 * The server-paged lists (src/hooks/useServerPagedList.ts), after the
 * founder's report of 15 Dec 2026: the Classrooms manager sat at "30 of 320 ·
 * Loading…", flickering, and asked the database for page two about three
 * times a second. Its rows are { classroom, closed } with no id of their own,
 * and the hook dropped every keyless row as a repeat.
 */
import React, { useEffect } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useServerPagedList, type PageFetcher, type UseServerPagedListResult } from './useServerPagedList'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeAll(() => {
  // jsdom has no IntersectionObserver; these tests page by hand.
  ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} }
})

let root: Root | null = null
afterEach(() => { if (root) act(() => root!.unmount()); root = null })

type Row = { classroom: { id: string }; closed: boolean }
const all: Row[] = Array.from({ length: 70 }, (_, i) => ({ classroom: { id: `c${i}` }, closed: false }))

async function mount<T>(fetchPage: PageFetcher<T>, rowKey?: (r: T) => string | undefined) {
  let current!: UseServerPagedListResult<T>
  function Probe() {
    const list = useServerPagedList(fetchPage, { rowKey })
    useEffect(() => { current = list })
    current = list
    return null
  }
  root = createRoot(document.createElement('div'))
  await act(async () => { root!.render(<Probe />) })
  return { get: () => current, more: async () => { await act(async () => { current.loadMore(); await Promise.resolve() }) } }
}

describe('useServerPagedList', () => {
  it('pages through rows with no id of their own, given their key', async () => {
    const fetchPage = vi.fn<PageFetcher<Row>>(async (offset, limit) => ({ rows: all.slice(offset, offset + limit), total: all.length }))
    const list = await mount(fetchPage, r => r.classroom.id)
    expect(list.get().rows).toHaveLength(30)
    await list.more()
    expect(list.get().rows).toHaveLength(60)
    await list.more()
    expect(list.get().rows).toHaveLength(70)
    expect(list.get().hasMore).toBe(false)
  })

  it('keeps keyless rows rather than dropping them as repeats', async () => {
    const fetchPage = vi.fn<PageFetcher<Row>>(async (offset, limit) => ({ rows: all.slice(offset, offset + limit), total: all.length }))
    const list = await mount(fetchPage)
    await list.more()
    expect(list.get().rows).toHaveLength(60)
  })

  it('stops asking on its own when a page brings nothing new', async () => {
    // A query whose order has ties can hand the same rows back for page two.
    const fetchPage = vi.fn<PageFetcher<Row>>(async (_offset, limit) => ({ rows: all.slice(0, limit), total: all.length }))
    const list = await mount(fetchPage, r => r.classroom.id)
    await list.more()
    expect(list.get().rows).toHaveLength(30)
    expect(list.get().loadingMore).toBe(false)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it('does not stay "Loading…" after a failed page', async () => {
    let fail = false
    const fetchPage = vi.fn<PageFetcher<Row>>(async (offset, limit) => {
      if (fail) throw new Error('offline')
      return { rows: all.slice(offset, offset + limit), total: all.length }
    })
    const list = await mount(fetchPage, r => r.classroom.id)
    fail = true
    await list.more()
    expect(list.get().loadingMore).toBe(false)
  })
})
