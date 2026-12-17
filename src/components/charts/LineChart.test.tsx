/**
 * @vitest-environment jsdom
 *
 * The Analysis charts (src/components/charts/LineChart.tsx), after the
 * founder's review of 15 Dec 2026: every value is a point you can see, joined
 * by straight lines rather than curves; the axes say what they measure; the
 * series differ by line style and point shape, not colour alone; and the
 * numbers are there as a table.
 */
import React from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import LineChart from '@/components/charts/LineChart'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeAll(() => {
  // jsdom has no ResizeObserver; the chart only needs it to learn its width.
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} disconnect() {} }
})

let root: Root | null = null
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = '' })

function render(ui: React.ReactElement): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  act(() => root!.render(ui))
  return el
}

const chart = (
  <LineChart
    labels={['Sep 26', 'Oct 26', 'Nov 26', 'Dec 26']}
    series={[
      { name: 'You', color: '#4f46e5', marker: 'circle', showValues: true, values: [10, 25, null, 40] },
      { name: 'Class average', color: '#059669', marker: 'square', dashed: true, values: [12, 18, 20, 22] },
    ]}
    unit=" EP"
    xTitle="Month"
    yTitle="EduPoints earned"
    ariaLabel="Your EduPoints by month"
  />
)

describe('LineChart', () => {
  it('joins the points with straight lines, never curves', () => {
    const el = render(chart)
    const lines = [...el.querySelectorAll('svg[role="img"] path[fill="none"]')].map(p => p.getAttribute('d') ?? '')
    expect(lines.length).toBeGreaterThan(0)
    for (const d of lines) expect(d).not.toMatch(/[CcSsQq]/)
  })

  it('draws a visible point for every value, each series in its own shape', () => {
    const el = render(chart)
    const svg = el.querySelector('svg[role="img"]')!
    // You: 3 values (one gap) as circles; the class average: 4 squares.
    expect(svg.querySelectorAll('circle[fill="#4f46e5"]')).toHaveLength(3)
    expect(svg.querySelectorAll('rect[fill="#059669"]')).toHaveLength(4)
  })

  it('says what each axis measures', () => {
    const el = render(chart)
    const text = el.querySelector('svg[role="img"]')!.textContent ?? ''
    expect(text).toContain('Month')
    expect(text).toContain('EduPoints earned')
  })

  it('prints the values of the series that asks for them', () => {
    const el = render(chart)
    const labels = [...el.querySelectorAll('svg[role="img"] text[fill="#4f46e5"]')].map(t => t.textContent)
    expect(labels).toEqual(['10', '25', '40'])
  })

  it('has the numbers as a table, with a dash for a gap', () => {
    const el = render(chart)
    const rows = [...el.querySelectorAll('details tbody tr')].map(tr => [...tr.children].map(c => c.textContent))
    expect(rows).toEqual([
      ['Sep 26', '10 EP', '12 EP'],
      ['Oct 26', '25 EP', '18 EP'],
      ['Nov 26', '—', '20 EP'],
      ['Dec 26', '40 EP', '22 EP'],
    ])
  })

  it('reads each point aloud from the keyboard', () => {
    const el = render(chart)
    const box = el.querySelector('[tabindex="0"]') as HTMLElement
    act(() => { box.focus() })
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Dec 26')
    act(() => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Nov 26')
  })
})
