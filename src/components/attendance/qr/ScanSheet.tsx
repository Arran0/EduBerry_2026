'use client'

/**
 * The camera behind every small camera button (attendance_qr_cards.sql,
 * ported from EdZee 0093): the class register and the staff attendance report
 * open this sheet, each with its own idea of what a card means there.
 *
 * A card is read, looked up, and the person comes up with what can be marked
 * for them; the scanner picks (the likeliest choice is lit, Enter takes it),
 * or, with "Mark at once" on, the likeliest choice is marked without a tap so
 * a phone can be left open at a door. Every mark comes back as a card that
 * says what was done, then the camera reads the next one.
 *
 * Phones get the whole screen; larger screens a dark panel in the middle.
 * Motion: the result card rises on a spring and the frame locks on a card;
 * with reduced motion asked for, both simply appear.
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertTriangle, Camera, Check, CheckCircle2, ImageUp, Loader2, RefreshCw, SwitchCamera, X, Zap,
} from 'lucide-react'
import { looksLikeAttendanceQr } from '@/lib/attendanceQr'
import { makeQrDetector, type QrDetector } from '@/lib/qrDetect'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { SCRIM_MOTION } from '@/lib/sheetMotion'

export type ScanTone = 'green' | 'red' | 'amber' | 'orange' | 'blue' | 'slate'

export interface ScanAction {
  key: string
  label: string
  tone: ScanTone
  /** A smaller second row (a staff member's day, set by hand). */
  secondary?: boolean
}

export interface ScanPerson {
  id: string
  name: string
  avatarUrl?: string | null
  /** The class, the role or the designation. */
  detail?: string | null
}

/** What a card means here, before anything is marked. */
export type ScanPlan =
  | {
      ok: true
      person: ScanPerson
      /** How their day stands now, e.g. "Not marked yet today". */
      now?: string | null
      actions: ScanAction[]
      /** The likeliest action: lit, taken by Enter, and taken at once with "Mark at once" on. */
      suggested: string | null
      /** A warning shown on the card (on approved leave, already checked out). */
      note?: string | null
    }
  | { ok: false; title: string; message: string; person?: ScanPerson | null; loud?: boolean }

export type ScanDone =
  | { ok: true; title: string; detail?: string | null; tone?: ScanTone; repeat?: boolean }
  | { ok: false; message: string }

interface Props {
  /** "Class 8B", "Staff". */
  title: string
  subtitle?: string
  /** What "Mark at once" does here, e.g. "Marks Present as soon as a card is read". */
  autoHint: string
  /** Where this browser remembers "Mark at once" for this screen. */
  autoKey: string
  plan: (token: string) => Promise<ScanPlan>
  perform: (token: string, plan: Extract<ScanPlan, { ok: true }>, action: string) => Promise<ScanDone>
  onClose: () => void
}

type Phase =
  | { k: 'scanning' }
  | { k: 'looking' }
  | { k: 'confirm'; token: string; plan: Extract<ScanPlan, { ok: true }>; busy: string | null }
  | { k: 'done'; done: Extract<ScanDone, { ok: true }>; person?: ScanPerson | null; again?: { token: string; plan: Extract<ScanPlan, { ok: true }> } }
  | { k: 'refused'; title: string; message: string; person?: ScanPerson | null; loud?: boolean }

interface Recent { id: number; name: string; detail: string; tone: ScanTone }

const TONE: Record<ScanTone, { solid: string; soft: string; ring: string; dot: string }> = {
  green:  { solid: 'bg-emerald-600 text-white', soft: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25', ring: 'ring-emerald-500', dot: 'bg-emerald-500' },
  red:    { solid: 'bg-red-600 text-white', soft: 'bg-red-50 text-red-800 ring-red-600/25', ring: 'ring-red-500', dot: 'bg-red-500' },
  amber:  { solid: 'bg-amber-500 text-white', soft: 'bg-amber-50 text-amber-900 ring-amber-500/30', ring: 'ring-amber-400', dot: 'bg-amber-500' },
  orange: { solid: 'bg-orange-500 text-white', soft: 'bg-orange-50 text-orange-900 ring-orange-500/30', ring: 'ring-orange-400', dot: 'bg-orange-500' },
  blue:   { solid: 'bg-[#13306B] text-white', soft: 'bg-blue-50 text-[#13306B] ring-[#13306B]/20', ring: 'ring-[#13306B]', dot: 'bg-[#13306B]' },
  slate:  { solid: 'bg-slate-800 text-white', soft: 'bg-slate-100 text-slate-800 ring-slate-900/10', ring: 'ring-slate-500', dot: 'bg-slate-400' },
}

/** How long a mark's card stays before the camera reads again. */
const DONE_MS = 1600
const REFUSED_MS = 3200
/** A card still in front of the camera after it was marked is not a second scan. */
const SAME_CARD_MS = 6000
const FACING_KEY = 'qr-scan-facing'

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?'
}

function Face({ person, size }: { person: ScanPerson; size: number }) {
  const [broken, setBroken] = useState(false)
  return (
    <span
      className="relative inline-flex items-center justify-center rounded-full bg-gradient-to-br from-[#3D3B40] to-[#27272A] text-[#E9DDBB] font-semibold flex-shrink-0 overflow-hidden ring-2 ring-white shadow-sm"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >
      {initials(person.name)}
      {person.avatarUrl && !broken && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.avatarUrl} alt="" className="absolute inset-0 w-full h-full object-cover" onError={() => setBroken(true)} />
      )}
    </span>
  )
}

/** A short tone through the speaker: one high note for a mark, two low for a refusal. */
function beep(ok: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const notes = ok ? [[880, 0]] : [[300, 0], [300, 0.16]]
    for (const [f, at] of notes) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at)
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.12)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + at)
      o.stop(ctx.currentTime + at + 0.14)
    }
    setTimeout(() => { void ctx.close() }, 600)
  } catch { /* no sound */ }
}

export default function ScanSheet(props: Props) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return null
  return createPortal(<Sheet {...props} />, document.body)
}

function Sheet({ title, subtitle, autoHint, autoKey, plan, perform, onClose }: Props) {
  const reduce = useReducedMotion()
  const titleId = useId()
  useBodyScrollLock(true)

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const detectorRef = useRef<QrDetector | null>(null)
  const busyRef = useRef(false)
  const lastRef = useRef<{ token: string; at: number } | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firstActionRef = useRef<HTMLButtonElement>(null)

  const [phase, setPhase] = useState<Phase>({ k: 'scanning' })
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const [camera, setCamera] = useState<'starting' | 'on' | 'failed'>('starting')
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [auto, setAuto] = useState(false)
  const autoRef = useRef(auto)
  autoRef.current = auto
  const [recent, setRecent] = useState<Recent[]>([])
  const [count, setCount] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    try {
      setAuto(localStorage.getItem(autoKey) === 'on')
      const f = localStorage.getItem(FACING_KEY)
      if (f === 'user' || f === 'environment') setFacing(f)
    } catch { /* not remembered */ }
  }, [autoKey])

  const toggleAuto = () => {
    setAuto(v => {
      try { localStorage.setItem(autoKey, v ? 'off' : 'on') } catch { /* not remembered */ }
      return !v
    })
  }

  // ── The camera ────────────────────────────────────────────────────────────
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
  }, [])

  const startCamera = useCallback(async (face: 'environment' | 'user') => {
    stopCamera()
    setCamera('starting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      })
      streamRef.current = stream
      const v = videoRef.current
      if (!v) { stopCamera(); return }
      v.srcObject = stream
      await v.play()
      detectorRef.current ??= await makeQrDetector(canvasRef.current!)
      setCamera('on')
    } catch (e) {
      console.error('camera failed:', e)
      stopCamera()
      setCamera('failed')
    }
  }, [stopCamera])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) { setCamera('failed'); return }
    void startCamera(facing)
    return stopCamera
  }, [facing, startCamera, stopCamera])

  const flip = () => {
    const next = facing === 'environment' ? 'user' : 'environment'
    try { localStorage.setItem(FACING_KEY, next) } catch { /* not remembered */ }
    setFacing(next)
  }

  // Left open at a door: keep the screen on while marking at once.
  useEffect(() => {
    if (!auto) return
    let lock: { release(): Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }
    nav.wakeLock?.request('screen').then(l => { lock = l }).catch(() => { /* not allowed here */ })
    return () => { void lock?.release().catch(() => {}) }
  }, [auto])

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current) }, [])

  const backToScanning = useCallback((after: number) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setPhase({ k: 'scanning' }), after)
  }, [])

  const note = useCallback((name: string, detail: string, tone: ScanTone) => {
    setRecent(prev => [{ id: ++seq.current, name, detail, tone }, ...prev].slice(0, 4))
  }, [])

  // ── A mark ────────────────────────────────────────────────────────────────
  const act = useCallback(async (token: string, p: Extract<ScanPlan, { ok: true }>, action: string) => {
    setPhase({ k: 'confirm', token, plan: p, busy: action })
    const done = await perform(token, p, action)
    if (!done.ok) {
      try { navigator.vibrate?.([60, 60, 60]) } catch { /* no vibration */ }
      if (autoRef.current) beep(false)
      setPhase({ k: 'refused', title: p.person.name, message: done.message, person: p.person })
      backToScanning(REFUSED_MS)
      return
    }
    try { navigator.vibrate?.(40) } catch { /* no vibration */ }
    if (autoRef.current) beep(true)
    lastRef.current = { token, at: Date.now() }
    if (!done.repeat) setCount(n => n + 1)
    note(p.person.name, done.title, done.tone ?? 'green')
    setPhase({ k: 'done', done, person: p.person, again: { token, plan: p } })
    backToScanning(autoRef.current ? DONE_MS : DONE_MS + 400)
  }, [perform, backToScanning, note])

  const handleToken = useCallback(async (raw: string) => {
    const token = raw.trim()
    if (!token || phaseRef.current.k !== 'scanning') return
    const now = Date.now()
    if (lastRef.current && lastRef.current.token === token && now - lastRef.current.at < SAME_CARD_MS) return
    lastRef.current = { token, at: now }

    if (!looksLikeAttendanceQr(token)) {
      setPhase({ k: 'refused', title: 'Not an attendance card', message: 'This QR is not one of this school\u2019s attendance cards.' })
      backToScanning(REFUSED_MS)
      return
    }

    setPhase({ k: 'looking' })
    const p = await plan(token)
    if (!p.ok) {
      try { navigator.vibrate?.([60, 60, 60]) } catch { /* no vibration */ }
      if (autoRef.current || p.loud) beep(false)
      setPhase({ k: 'refused', title: p.title, message: p.message, person: p.person, loud: p.loud })
      backToScanning(p.loud ? REFUSED_MS + 1500 : REFUSED_MS)
      return
    }
    try { navigator.vibrate?.(25) } catch { /* no vibration */ }
    if (autoRef.current && p.suggested) {
      await act(token, p, p.suggested)
      return
    }
    setPhase({ k: 'confirm', token, plan: p, busy: null })
  }, [plan, act, backToScanning])

  const handleRef = useRef(handleToken)
  useEffect(() => { handleRef.current = handleToken }, [handleToken])

  // Read a frame every fifth of a second while the camera looks for a card.
  useEffect(() => {
    if (camera !== 'on' || phase.k !== 'scanning') return
    const t = setInterval(async () => {
      const v = videoRef.current
      const d = detectorRef.current
      if (!v || !d || busyRef.current || v.readyState < 2) return
      busyRef.current = true
      try {
        const text = await d(v, v.videoWidth, v.videoHeight)
        if (text) await handleRef.current(text)
      } catch { /* a frame that couldn't be read */ }
      busyRef.current = false
    }, 200)
    return () => clearInterval(t)
  }, [camera, phase.k])

  const fromImage = async (file: File | undefined) => {
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file)
      const d = detectorRef.current ?? await makeQrDetector(canvasRef.current!)
      detectorRef.current = d
      const text = await d(bitmap, bitmap.width, bitmap.height)
      if (timerRef.current) clearTimeout(timerRef.current)
      if (phaseRef.current.k !== 'scanning') setPhase({ k: 'scanning' })
      phaseRef.current = { k: 'scanning' }
      lastRef.current = null
      if (text) await handleRef.current(text)
      else { setPhase({ k: 'refused', title: 'No QR found', message: 'No QR was found in that picture. Try one closer to the card.' }); backToScanning(REFUSED_MS) }
    } catch (e) {
      console.error('picture scan failed:', e)
    }
  }

  // Keys: Escape closes (or cancels a choice), Enter takes the lit choice,
  // 1–9 take a choice by its place. A reader that types (a USB QR gun) is
  // read from fast keys ending in Enter.
  const typedRef = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ph = phaseRef.current
      if (e.key === 'Escape') {
        e.preventDefault()
        if (ph.k === 'confirm' && !ph.busy) { lastRef.current = null; setPhase({ k: 'scanning' }) }
        else onClose()
        return
      }
      if (ph.k === 'confirm' && !ph.busy) {
        const all = ph.plan.actions
        if (e.key === 'Enter' && ph.plan.suggested && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault(); void act(ph.token, ph.plan, ph.plan.suggested); return
        }
        const n = Number(e.key)
        if (n >= 1 && n <= all.length) { e.preventDefault(); void act(ph.token, ph.plan, all[n - 1].key); return }
      }
      if (ph.k !== 'scanning') return
      const now = Date.now()
      const buf = typedRef.current
      if (now - buf.at > 120) buf.text = ''
      buf.at = now
      if (e.key === 'Enter') {
        const text = buf.text
        buf.text = ''
        if (text.length >= 4) { e.preventDefault(); void handleRef.current(text) }
      } else if (e.key.length === 1) {
        buf.text += e.key
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [act, onClose])

  useEffect(() => {
    if (phase.k === 'confirm' && !phase.busy) firstActionRef.current?.focus()
  }, [phase])

  const confirm = phase.k === 'confirm' ? phase : null
  const primary = confirm?.plan.actions.filter(a => !a.secondary) ?? []
  const secondary = confirm?.plan.actions.filter(a => a.secondary) ?? []

  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 420, damping: 36, mass: 0.8 }
  const cardMotion = reduce
    ? { initial: false as const, animate: { y: 0, opacity: 1 }, exit: { opacity: 0, transition: { duration: 0 } } }
    : { initial: { y: 48, opacity: 0 }, animate: { y: 0, opacity: 1 }, exit: { y: 24, opacity: 0, transition: { duration: 0.16 } } }

  const frameTone = phase.k === 'done' ? 'border-emerald-400' : phase.k === 'refused' ? 'border-red-400' : phase.k === 'scanning' ? 'border-white/85' : 'border-[#E9DDBB]'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[9990] flex items-stretch sm:items-center justify-center sm:p-6"
    >
      {/* Only the dim fades; the panel holds a video, and a faded panel with
          layers of its own can flash black in Chrome (src/lib/sheetMotion.ts). */}
      <motion.div className="absolute inset-0 bg-black/70 hidden sm:block" onClick={onClose} aria-hidden {...SCRIM_MOTION} />
      <motion.div
        className="relative w-full sm:max-w-[460px] h-[100dvh] sm:h-[min(780px,92dvh)] sm:rounded-[28px] overflow-hidden bg-[#0E0E10] text-white flex flex-col shadow-2xl"
        initial={reduce ? false : { y: '100vh' }}
        animate={{ y: 0 }}
        transition={spring}
      >
        {/* The camera fills the sheet; everything else floats on it. */}
        <video
          ref={videoRef}
          playsInline
          muted
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${camera === 'on' ? 'opacity-100' : 'opacity-0'} ${facing === 'user' ? '-scale-x-100' : ''}`}
        />
        <canvas ref={canvasRef} className="hidden" />
        <div className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/75 to-transparent pointer-events-none" aria-hidden />
        <div className="absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/85 via-black/50 to-transparent pointer-events-none" aria-hidden />

        {/* Header */}
        <div className="relative z-10 flex items-start gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:pt-3">
          <button
            onClick={onClose}
            aria-label="Close the scanner"
            className="w-11 h-11 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9DDBB]"
          >
            <X size={20} />
          </button>
          <div className="flex-1 min-w-0 pt-1">
            <h2 id={titleId} className="text-[15px] font-semibold leading-tight truncate">{title}</h2>
            <p className="text-[12px] text-white/65 truncate">
              {subtitle ?? 'Scan QR cards'}{count > 0 ? ` · ${count} marked` : ''}
            </p>
          </div>
          <button
            onClick={flip}
            aria-label={facing === 'environment' ? 'Use the front camera' : 'Use the back camera'}
            title={facing === 'environment' ? 'Front camera' : 'Back camera'}
            className="w-11 h-11 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9DDBB]"
          >
            <SwitchCamera size={19} />
          </button>
        </div>

        {/* Mark at once */}
        <div className="relative z-10 px-3 mt-2">
          <button
            role="switch"
            aria-checked={auto}
            onClick={toggleAuto}
            className={`w-full flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9DDBB] ${auto ? 'bg-[#B8983C]/30 ring-1 ring-[#E9DDBB]/50' : 'bg-white/10 hover:bg-white/15'}`}
          >
            <Zap size={16} className={auto ? 'text-[#E9DDBB]' : 'text-white/70'} />
            <span className="flex-1 min-w-0">
              <span className="block text-[13.5px] font-semibold">Mark at once</span>
              <span className="block text-[11.5px] text-white/70 leading-snug">{auto ? autoHint : 'Off: you see who it is and choose'}</span>
            </span>
            <span className={`relative w-10 h-6 rounded-full transition-colors flex-shrink-0 ${auto ? 'bg-[#E9DDBB]' : 'bg-white/25'}`} aria-hidden>
              <motion.span
                className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow"
                animate={{ left: auto ? 18 : 2 }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 600, damping: 34 }}
              />
            </span>
          </button>
        </div>

        {/* The frame */}
        <div className="relative z-0 flex-1 flex items-center justify-center pointer-events-none">
          <motion.div
            className="relative w-[62vw] max-w-[260px] aspect-square rounded-[28px] shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]"
            animate={reduce ? undefined : { scale: phase.k === 'looking' ? 0.94 : 1 }}
            transition={spring}
          >
            {(['tl', 'tr', 'bl', 'br'] as const).map(c => (
              <span
                key={c}
                aria-hidden
                className={`absolute w-10 h-10 border-[3.5px] transition-colors duration-200 ${frameTone} ${
                  c === 'tl' ? 'top-0 left-0 border-r-0 border-b-0 rounded-tl-[28px]'
                    : c === 'tr' ? 'top-0 right-0 border-l-0 border-b-0 rounded-tr-[28px]'
                      : c === 'bl' ? 'bottom-0 left-0 border-r-0 border-t-0 rounded-bl-[28px]'
                        : 'bottom-0 right-0 border-l-0 border-t-0 rounded-br-[28px]'
                }`}
              />
            ))}
            {phase.k === 'scanning' && camera === 'on' && !reduce && (
              <span aria-hidden className="qr-scanline absolute left-4 right-4 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#E9DDBB] to-transparent" />
            )}
            {phase.k === 'looking' && (
              <span className="absolute inset-0 flex items-center justify-center">
                <Loader2 size={30} className="animate-spin text-[#E9DDBB]" aria-label="Looking up the card" />
              </span>
            )}
          </motion.div>

          {camera !== 'on' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center pointer-events-auto">
              {camera === 'starting' ? (
                <>
                  <Loader2 size={26} className="animate-spin text-white/70" />
                  <p className="text-[13px] text-white/75">Opening the camera…</p>
                </>
              ) : (
                <>
                  <Camera size={28} className="text-white/60" />
                  <p className="text-[13.5px] text-white/85 max-w-[30ch]">The camera didn&apos;t open. Allow camera access for this site, or scan a photo of the card.</p>
                  <button
                    onClick={() => void startCamera(facing)}
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-white text-slate-900 text-[13.5px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9DDBB]"
                  >
                    <RefreshCw size={15} /> Try again
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* The card for the person, or what was done */}
        <div className="relative z-10 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 space-y-2" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            {confirm && (
              <motion.div key={`c-${confirm.token}`} {...cardMotion} transition={spring} className="rounded-[24px] bg-white text-slate-900 p-3.5 shadow-xl">
                <div className="flex items-center gap-3">
                  <Face person={confirm.plan.person} size={56} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[16px] font-bold leading-tight truncate">{confirm.plan.person.name}</p>
                    {confirm.plan.person.detail && <p className="text-[12.5px] text-slate-500 truncate">{confirm.plan.person.detail}</p>}
                    {confirm.plan.now && <p className="text-[12px] text-slate-600 mt-0.5 truncate">{confirm.plan.now}</p>}
                  </div>
                </div>
                {confirm.plan.note && (
                  <p className="mt-2.5 flex items-start gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900 ring-1 ring-amber-500/20">
                    <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" /> {confirm.plan.note}
                  </p>
                )}
                {primary.length > 0 && (
                  <div className={`mt-3 grid gap-2 ${primary.length >= 4 ? 'grid-cols-2 min-[380px]:grid-cols-4' : primary.length === 3 ? 'grid-cols-3' : primary.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {primary.map((a, i) => {
                      const lit = a.key === confirm.plan.suggested
                      const busy = confirm.busy === a.key
                      return (
                        <button
                          key={a.key}
                          ref={i === 0 ? firstActionRef : undefined}
                          onClick={() => void act(confirm.token, confirm.plan, a.key)}
                          disabled={!!confirm.busy}
                          aria-keyshortcuts={lit ? 'Enter' : String(confirm.plan.actions.indexOf(a) + 1)}
                          className={`relative h-12 rounded-2xl text-[14px] font-semibold transition active:scale-[0.97] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${TONE[a.tone].ring} ${
                            lit ? `${TONE[a.tone].solid} shadow-md` : `ring-1 ${TONE[a.tone].soft} hover:brightness-95`
                          }`}
                        >
                          {busy ? <Loader2 size={16} className="animate-spin mx-auto" /> : a.label}
                        </button>
                      )
                    })}
                  </div>
                )}
                {secondary.length > 0 && (
                  <div className="mt-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">Or set the day</p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {secondary.map(a => (
                        <button
                          key={a.key}
                          onClick={() => void act(confirm.token, confirm.plan, a.key)}
                          disabled={!!confirm.busy}
                          className={`h-10 rounded-xl text-[12.5px] font-semibold ring-1 transition active:scale-[0.97] disabled:opacity-60 ${TONE[a.tone].soft} hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 ${TONE[a.tone].ring}`}
                        >
                          {confirm.busy === a.key ? <Loader2 size={14} className="animate-spin mx-auto" /> : a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  onClick={() => { lastRef.current = null; setPhase({ k: 'scanning' }) }}
                  disabled={!!confirm.busy}
                  className="mt-2.5 w-full h-10 rounded-xl text-[13px] font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                >
                  Not now · scan the next card
                </button>
              </motion.div>
            )}

            {phase.k === 'done' && (
              <motion.div key={`d-${seq.current}`} {...cardMotion} transition={spring} className="rounded-[24px] bg-white text-slate-900 p-3.5 shadow-xl">
                <div className="flex items-center gap-3">
                  {phase.person ? <Face person={phase.person} size={48} /> : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold leading-tight truncate">{phase.person?.name ?? phase.done.title}</p>
                    <p className="text-[13px] text-slate-600 truncate">{phase.person ? phase.done.title : phase.done.detail}</p>
                    {phase.person && phase.done.detail && <p className="text-[12px] text-slate-500 truncate">{phase.done.detail}</p>}
                  </div>
                  <motion.span
                    className={`w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 ${phase.done.repeat ? 'bg-slate-100 text-slate-600' : 'bg-emerald-500 text-white'}`}
                    initial={reduce ? false : { scale: 0.4, rotate: -20 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 18 }}
                    aria-hidden
                  >
                    <Check size={22} strokeWidth={3} />
                  </motion.span>
                </div>
                {phase.again && phase.again.plan.actions.length > 1 && (
                  <button
                    onClick={() => {
                      if (timerRef.current) clearTimeout(timerRef.current)
                      const again = phase.again!
                      setPhase({ k: 'confirm', token: again.token, plan: { ...again.plan, suggested: null }, busy: null })
                    }}
                    className="mt-2.5 w-full h-10 rounded-xl text-[13px] font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100"
                  >
                    Change
                  </button>
                )}
              </motion.div>
            )}

            {phase.k === 'refused' && (
              <motion.div
                key={`r-${seq.current}-${phase.title}`}
                {...cardMotion}
                transition={spring}
                role="alert"
                className={`rounded-[24px] p-3.5 shadow-xl ${phase.loud ? 'bg-red-600 text-white' : 'bg-white text-slate-900'}`}
              >
                <div className="flex items-center gap-3">
                  {phase.person ? <Face person={phase.person} size={48} /> : (
                    <span className={`w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 ${phase.loud ? 'bg-white/20' : 'bg-red-50 text-red-600'}`}>
                      <AlertTriangle size={20} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold leading-tight truncate">{phase.title}</p>
                    <p className={`text-[13px] leading-snug ${phase.loud ? 'text-white/90' : 'text-slate-600'}`}>{phase.message}</p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {(phase.k === 'scanning' || phase.k === 'looking') && (
            <div className="space-y-2">
              {recent.length > 0 && (
                <ul className="flex gap-1.5 overflow-hidden" aria-label="Just marked">
                  {recent.map(r => (
                    <li key={r.id} className="min-w-0 flex items-center gap-1.5 rounded-full bg-white/12 backdrop-blur-md px-2.5 py-1 text-[11.5px]">
                      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${TONE[r.tone].dot}`} aria-hidden />
                      <span className="truncate max-w-[9rem]"><span className="font-semibold">{r.name.split(' ')[0]}</span> {r.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex items-center gap-2">
                <p className="flex-1 text-[12.5px] text-white/80">
                  <CheckCircle2 size={13} className="inline -mt-0.5 mr-1 text-[#E9DDBB]" />
                  Hold a card inside the frame
                </p>
                <label className="inline-flex items-center gap-1.5 h-11 px-4 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-md text-[13px] font-semibold cursor-pointer focus-within:ring-2 focus-within:ring-[#E9DDBB]">
                  <ImageUp size={15} /> Photo
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    aria-label="Scan a picture of the card"
                    onChange={e => { void fromImage(e.target.files?.[0]); e.target.value = '' }}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  )
}

/** The small camera button that opens the sheet. */
export function ScanButton({ onClick, className = '', label = 'Scan QR cards' }: { onClick: () => void; className?: string; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`relative inline-flex items-center justify-center flex-shrink-0 rounded-full transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8983C]/60 before:absolute before:-inset-1.5 before:content-[''] ${className}`}
    >
      <Camera size={15} aria-hidden />
    </button>
  )
}
