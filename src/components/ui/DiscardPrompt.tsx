'use client'

import React, { useEffect, useRef, useState } from 'react'
import { FIELD_SELECTOR } from '@/lib/modalGuard'

/** An edit worth guarding: typing or choosing in a field that is not a search box. */
export function isEdit(e: Event): boolean {
  const el = e.target as HTMLElement | null
  if (!el || !el.matches) return false
  return el.matches(FIELD_SELECTOR) && !el.closest('[data-no-dirty]')
}

/**
 * "Discard your changes?", drawn over the pop-up it guards. Its parent must be
 * positioned (the pop-up's fixed overlay is). Clicks stay inside it, so the
 * pop-up's own backdrop handler never sees them.
 */
export function DiscardPrompt({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Discard your changes?"
      className="absolute inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/40"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-xl text-center">
        <p className="text-[15px] font-bold text-slate-900">Discard your changes?</p>
        <p className="mt-1 text-xs text-slate-500">What you typed will be lost.</p>
        <div className="mt-4 flex gap-2">
          <button type="button" autoFocus onClick={onKeep} className="flex-1 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200">Keep editing</button>
          <button type="button" onClick={onDiscard} className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700">Discard</button>
        </div>
      </div>
    </div>
  )
}

/**
 * The close-button half of the pop-up rule (see ModalShell)
 * for a pop-up that draws its own backdrop instead of using ModalShell.
 * Spread `trackEdits` on the pop-up's panel, call `requestClose` from its close
 * button, and render `prompt` inside its fixed overlay. Once something inside
 * has been typed or chosen (or `dirty` is true), closing asks first; before
 * that it closes at once. The backdrop half is guardBackdrop (lib/modalGuard).
 * A pop-up that stays mounted while hidden passes `open`, so each opening
 * starts unchanged.
 */
export function useDiscardGuard(onClose: () => void, { dirty, open = true }: { dirty?: boolean; open?: boolean } = {}) {
  const touched = useRef(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (!open) { touched.current = false; setAsking(false) }
  }, [open])
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const requestClose = () => {
    if (dirty ?? touched.current) setAsking(true)
    else onCloseRef.current()
  }
  const noteEdit = (e: React.SyntheticEvent) => {
    if (isEdit(e.nativeEvent)) touched.current = true
  }
  const prompt = asking ? (
    <DiscardPrompt
      onKeep={() => setAsking(false)}
      onDiscard={() => { setAsking(false); touched.current = false; onCloseRef.current() }}
    />
  ) : null
  return { requestClose, trackEdits: { onInputCapture: noteEdit, onChangeCapture: noteEdit }, prompt }
}
