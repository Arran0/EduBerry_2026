'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

export type MarkerShape = 'circle' | 'square' | 'diamond' | 'triangle'

export interface ChartSeries {
  name: string
  color: string
  /** One value per x label; null = no data point (gap). */
  values: (number | null)[]
  /** Draw the line dashed — for reference lines (a benchmark, a top score). */
  dashed?: boolean
  /** Draw the line dotted — a third style, so no two series differ by colour alone. */
  dotted?: boolean
  /** The shape of this series' points. Each series gets its own, so the chart
   *  reads without colour. Circle when omitted. */
  marker?: MarkerShape
  /** Print each value beside its point — for the one series the reader cares
   *  most about. Only when the chart has room (12 points or fewer). */
  showValues?: boolean
  /** Fill a soft gradient under the line. Best on one series only. */
  area?: boolean
  /** Optional per-point note shown after the value in the tooltip (e.g. who). */
  detail?: (string | null)[]
}

interface LineChartProps {
  labels: string[]
  series: ChartSeries[]
  /** Fixed y-axis maximum (e.g. 100 for percentages). Auto when omitted. */
  yMax?: number
  /** Suffix appended to value labels/tooltip, e.g. '%' or ' EP'. */
  unit?: string
  height?: number
  /** What the x axis runs along, e.g. "Month" — printed under it. */
  xTitle?: string
  /** What the y axis measures, e.g. "EduPoints" — printed up its side. */
  yTitle?: string
  /** A column to mark as selected (a soft band behind it). */
  activeIndex?: number | null
  /** Makes each column clickable, e.g. to pick that month. */
  onSelectIndex?: (i: number) => void
  /** Accessible name for the chart. */
  ariaLabel?: string
}

type Pt = { x: number; y: number }

/** Straight segments from point to point: every value is a point the reader
 *  can see, with no curve suggesting values between them that never existed. */
function linePath(pts: Pt[]): string {
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ')
}

/** Runs of consecutive non-null points — a null breaks the line. */
function segments(values: (number | null)[], xAt: (i: number) => number, yAt: (v: number) => number): Pt[][] {
  const out: Pt[][] = []
  let cur: Pt[] = []
  values.forEach((v, i) => {
    if (v == null) { if (cur.length) out.push(cur); cur = []; return }
    cur.push({ x: xAt(i), y: yAt(v) })
  })
  if (cur.length) out.push(cur)
  return out
}

/** A y-axis maximum that lands on a round number, so ticks read 0/25/50/75/100
 *  rather than 0/29/58/87/116. */
function niceMax(v: number): number {
  if (v <= 0) return 4
  const raw = v / 4
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(s => s * pow >= raw) ?? 10
  return Math.round(step * pow * 4 * 1000) / 1000
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

function Marker({ shape = 'circle', x, y, r, color }: { shape?: MarkerShape; x: number; y: number; r: number; color: string }) {
  const common = { fill: color, stroke: 'white', strokeWidth: 1.5 }
  if (shape === 'square') return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={1} {...common} />
  if (shape === 'diamond') {
    const d = r * 1.35
    return <path d={`M${x},${y - d} L${x + d},${y} L${x},${y + d} L${x - d},${y} Z`} {...common} />
  }
  if (shape === 'triangle') {
    const d = r * 1.4
    return <path d={`M${x},${y - d} L${x + d},${y + d * 0.8} L${x - d},${y + d * 0.8} Z`} {...common} />
  }
  return <circle cx={x} cy={y} r={r} {...common} />
}

const dashOf = (s: ChartSeries) => (s.dashed ? '6 5' : s.dotted ? '1.5 4' : undefined)

// Dependency-free SVG line chart: gridlines, titled axes, straight lines
// through plainly marked points (a shape per series), an optional area wash,
// a column tooltip listing every series at that x, and the numbers as a table
// for anyone who would rather read them. Matches the hand-rolled SVG approach
// used elsewhere in the app (see tasks/TaskAnalytics donut) so we avoid
// pulling in a charting library.
export default function LineChart({
  labels, series, yMax, unit = '', height = 220, xTitle, yTitle, activeIndex = null, onSelectIndex, ariaLabel,
}: LineChartProps) {
  const [hover, setHover] = useState<number | null>(null)
  const gradId = useId().replace(/:/g, '')

  // Drawn at the container's real width, so labels keep their size on a phone
  // instead of shrinking with a scaled-down viewBox.
  const boxRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  const empty = labels.length === 0
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width)
      if (w > 0) setW(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [empty])

  const H = height
  const padL = yTitle ? 50 : 36
  const padR = 14
  const padT = 18
  const padB = xTitle ? 46 : 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const n = labels.length

  const max = useMemo(() => {
    if (yMax) return yMax
    const all = series.flatMap(s => s.values.filter((v): v is number => v != null))
    return niceMax(all.length ? Math.max(...all) : 0)
  }, [series, yMax])

  // Points sit inside the plot, not on its edges, so the first and last
  // markers and their labels never touch the axes.
  const inset = n <= 1 ? 0 : Math.min(18, plotW / (n * 2))
  const xAt = (i: number) => padL + (n <= 1 ? plotW / 2 : inset + ((plotW - inset * 2) * i) / (n - 1))
  const yAt = (v: number) => padT + plotH - (plotH * v) / max
  const colW = n <= 1 ? plotW : (plotW - inset * 2) / (n - 1)

  const tickVals = Array.from({ length: 5 }, (_, k) => (max * k) / 4)
  const valuesFit = n <= 12 && plotW / Math.max(1, n) >= 34

  if (n === 0) {
    return <p className="text-sm text-slate-400 text-center py-8">No data to chart yet.</p>
  }

  const step = Math.ceil(n / Math.max(2, Math.floor(plotW / 70)))
  const shown = hover ?? null

  // Arrow keys step through the points, as hovering does; Enter picks one.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = hover ?? activeIndex ?? n - 1
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      setHover(Math.min(n - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1))))
    } else if ((e.key === 'Enter' || e.key === ' ') && onSelectIndex) {
      e.preventDefault()
      onSelectIndex(at)
    } else if (e.key === 'Escape') {
      setHover(null)
    }
  }

  return (
    <div className="w-full">
      <div
        ref={boxRef}
        className="relative rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60"
        tabIndex={0}
        aria-label={ariaLabel ? `${ariaLabel}. Use the arrow keys to read each point.` : undefined}
        onKeyDown={onKeyDown}
        onFocus={() => setHover(prev => prev ?? activeIndex ?? n - 1)}
        onBlur={() => setHover(null)}
        onMouseLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block" role="img" aria-label={ariaLabel}>
          <defs>
            {series.map((s, si) => s.area && (
              <linearGradient key={si} id={`${gradId}-a${si}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.18} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>

          {/* Selected column */}
          {activeIndex != null && activeIndex >= 0 && activeIndex < n && (
            <rect
              x={Math.min(W - Math.min(colW, 64), Math.max(padL - 6, xAt(activeIndex) - Math.min(colW, 64) / 2))}
              y={padT - 8}
              width={Math.min(colW, 64)}
              height={plotH + 14}
              rx={10}
              fill="#f1f5f9"
            />
          )}

          {/* Gridlines + y tick labels */}
          {tickVals.map((tv, k) => (
            <g key={k}>
              <line
                x1={padL} y1={yAt(tv)} x2={W - padR} y2={yAt(tv)}
                stroke={k === 0 ? '#cbd5e1' : '#eef2f6'} strokeWidth={1}
              />
              <text x={padL - 8} y={yAt(tv) + 3.5} textAnchor="end" fontSize={11} fill="#64748b" className="tabular-nums">
                {fmt(Math.round(tv * 10) / 10)}
              </text>
            </g>
          ))}
          {/* The y axis itself */}
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#cbd5e1" strokeWidth={1} />

          {/* Axis titles: what each axis measures, in words */}
          {yTitle && (
            <text
              x={14} y={padT + plotH / 2} textAnchor="middle" fontSize={11} fontWeight={600} fill="#475569"
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
            >
              {yTitle}
            </text>
          )}
          {xTitle && (
            <text x={padL + plotW / 2} y={H - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#475569">
              {xTitle}
            </text>
          )}

          {/* x tick labels (thinned if crowded) */}
          {labels.map((lab, i) => {
            if (i % step !== 0 && i !== n - 1) return null
            const active = i === activeIndex || i === shown
            const maxChars = Math.max(4, Math.floor((plotW / Math.ceil(n / step)) / 6.5))
            return (
              <text
                key={i} x={xAt(i)} y={padT + plotH + 17} textAnchor="middle" fontSize={11}
                fill={active ? '#0f172a' : '#64748b'} fontWeight={active ? 600 : 400}
              >
                {lab.length > maxChars ? lab.slice(0, maxChars - 1) + '…' : lab}
              </text>
            )
          })}

          {/* Hover guide */}
          {shown != null && (
            <line x1={xAt(shown)} y1={padT} x2={xAt(shown)} y2={padT + plotH} stroke="#94a3b8" strokeWidth={1} strokeDasharray="2 3" />
          )}

          {/* Series: area, line, then a marker on every point */}
          {series.map((s, si) => {
            const segs = segments(s.values, xAt, yAt)
            return (
              <g key={si}>
                {s.area && segs.map((seg, k) => seg.length > 1 && (
                  <path
                    key={`a${k}`}
                    d={`${linePath(seg)} L${seg[seg.length - 1].x},${padT + plotH} L${seg[0].x},${padT + plotH} Z`}
                    fill={`url(#${gradId}-a${si})`}
                  />
                ))}
                {segs.map((seg, k) => (
                  <path
                    key={k} d={linePath(seg)} fill="none" stroke={s.color}
                    strokeWidth={s.dashed || s.dotted ? 1.75 : 2} strokeLinecap="round" strokeLinejoin="round"
                    strokeDasharray={dashOf(s)} opacity={0.85}
                  />
                ))}
                {s.values.map((v, i) => v == null ? null : (
                  <Marker key={i} shape={s.marker} x={xAt(i)} y={yAt(v)} r={shown === i ? 5.5 : 4} color={s.color} />
                ))}
              </g>
            )
          })}

          {/* Values, over every line and point so none is hidden. A label goes
              above its point, or below when another series' point sits just
              above it. */}
          {valuesFit && series.map((s, si) => s.showValues && s.values.map((v, i) => {
            if (v == null) return null
            const y = yAt(v)
            const crowdedAbove = series.some((o, oi) => {
              const ov = o.values[i]
              return oi !== si && ov != null && yAt(ov) < y + 2 && y - yAt(ov) < 18
            })
            const ly = crowdedAbove && y + 17 < padT + plotH ? y + 17 : y - 9
            return (
              <text
                key={`v${si}-${i}`} x={xAt(i)} y={ly} textAnchor="middle" fontSize={10.5} fontWeight={700}
                fill={s.color} stroke="white" strokeWidth={3} paintOrder="stroke" className="tabular-nums"
              >
                {fmt(v)}
              </text>
            )
          }))}

          {/* Hit columns — one per label, full height */}
          {labels.map((_, i) => (
            <rect
              key={i}
              x={n <= 1 ? padL : xAt(i) - colW / 2}
              y={0}
              width={n <= 1 ? plotW : colW}
              height={H}
              fill="transparent"
              style={{ cursor: onSelectIndex ? 'pointer' : 'default' }}
              onMouseEnter={() => setHover(i)}
              onClick={() => { setHover(i); onSelectIndex?.(i) }}
            />
          ))}
        </svg>

        {/* Tooltip — HTML so it stays crisp at any width */}
        {shown != null && (() => {
          const leftPct = (xAt(shown) / W) * 100
          const rows = series
            .map(s => ({ s, v: s.values[shown], d: s.detail?.[shown] ?? null }))
            .filter(r => r.v != null)
          if (rows.length === 0) return null
          return (
            <div
              className="pointer-events-none absolute top-1 z-10 w-max min-w-[9rem] max-w-[16rem] rounded-xl bg-slate-900/95 text-white px-3 py-2 shadow-[0_12px_32px_-12px_rgba(15,23,42,0.6)]"
              style={{
                left: `${leftPct}%`,
                transform: `translateX(${leftPct > 66 ? 'calc(-100% - 10px)' : leftPct < 34 ? '10px' : '-50%'})`,
              }}
              role="status"
            >
              <p className="text-[11px] font-semibold text-white/70 mb-1">{labels[shown]}</p>
              {rows.map(({ s, v, d }) => (
                <p key={s.name} className="flex items-start gap-2 text-[12px] leading-snug py-0.5">
                  <svg width="10" height="10" aria-hidden className="mt-[3px] flex-shrink-0 overflow-visible">
                    <Marker shape={s.marker} x={5} y={5} r={4} color={s.color} />
                  </svg>
                  <span className="min-w-0 flex-1">
                    <span className="text-white/75">{s.name}</span>
                    {d && <span className="block text-[11px] text-white/55">{d}</span>}
                  </span>
                  <span className="font-semibold tabular-nums">{fmt(v as number)}{unit}</span>
                </p>
              ))}
            </div>
          )
        })()}
      </div>

      {/* Legend: the line style and point shape, not just the colour */}
      {series.length > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 justify-center">
          {series.map((s, si) => (
            <span key={si} className="flex items-center gap-1.5 text-[12px] font-medium text-slate-600">
              <svg width="24" height="10" aria-hidden className="flex-shrink-0 overflow-visible">
                <line x1="1" y1="5" x2="23" y2="5" stroke={s.color} strokeWidth={2} strokeLinecap="round" strokeDasharray={s.dashed ? '4 3' : s.dotted ? '1 3' : undefined} />
                <Marker shape={s.marker} x={12} y={5} r={3.5} color={s.color} />
              </svg>
              {s.name}
            </span>
          ))}
        </div>
      )}

      {/* The numbers, for anyone who would rather read them than a chart */}
      <details className="mt-2 group">
        <summary className="cursor-pointer select-none text-[12px] font-semibold text-slate-500 hover:text-slate-700 w-max mx-auto list-none flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60">
          <span className="group-open:hidden">Show the numbers</span>
          <span className="hidden group-open:inline">Hide the numbers</span>
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th scope="col" className="text-left font-semibold py-1.5 pr-3">{xTitle ?? 'Point'}</th>
                {series.map(s => (
                  <th key={s.name} scope="col" className="text-right font-semibold py-1.5 px-2 whitespace-nowrap">{s.name}{yTitle ? '' : unit ? ` (${unit.trim()})` : ''}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((lab, i) => (
                <tr key={i} className="border-b border-slate-100 last:border-0">
                  <th scope="row" className="text-left font-medium text-slate-700 py-1.5 pr-3">{lab}</th>
                  {series.map(s => (
                    <td key={s.name} className="text-right text-slate-700 py-1.5 px-2">
                      {s.values[i] == null ? '—' : `${fmt(s.values[i] as number)}${unit}`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
