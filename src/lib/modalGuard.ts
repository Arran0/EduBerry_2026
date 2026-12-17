import type React from 'react'

/** Fields that make a pop-up a form. A search box is a filter, not a form. */
export const FIELD_SELECTOR =
  'textarea, select, [contenteditable="true"], input:not([type="search"]):not([type="hidden"]):not([type="button"]):not([type="submit"]):not([role="searchbox"]):not([data-no-dirty])'

/**
 * Click handler for the backdrop of a hand-rolled pop-up (one not built on
 * ModalShell). A pop-up that holds a form never closes on an outside click;
 * a read-only one still does. The backdrop is either a sibling of the panel
 * (its parent is the pop-up) or the wrapper around it (it is the pop-up).
 * `selfOnly` is for wrappers that close only when the click lands on the
 * wrapper itself rather than on the panel inside it.
 */
export function guardBackdrop(onClose: () => void, selfOnly = false) {
  return (e: React.MouseEvent<HTMLElement>) => {
    if (selfOnly && e.target !== e.currentTarget) return
    const el = e.currentTarget
    const root = el.childElementCount ? el : el.parentElement
    if (root?.querySelector(FIELD_SELECTOR)) return
    onClose()
  }
}
