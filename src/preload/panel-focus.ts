// Moves the keyboard between the controls of an Account's panel, for the Tab the browser hands over (it never lets the panel's Tab
// reach the sheet's buttons). The order is the document's: controls with a positive tabindex first, then the rest in page order.

const FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, [tabindex], [contenteditable=""], [contenteditable="true"], audio[controls], video[controls]'

/** The control after (or before) `current` in a ring of `count`; the first (or last) when nothing is focused. -1 when there is none. */
export function nextIndex (count: number, current: number, reverse: boolean): number {
  if (count <= 0) return -1
  if (current < 0) return reverse ? count - 1 : 0
  return reverse ? (current - 1 + count) % count : (current + 1) % count
}

function reachable (element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.matches(':disabled') || element.closest('[inert]') !== null) return false
  return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
}

function tabOrder (): HTMLElement[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(reachable)
  return [...all.filter((element) => element.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...all.filter((element) => element.tabIndex === 0)]
}

/** Focuses the next control of the panel, wrapping round; nothing moves when the panel has none. */
export function moveFocus (reverse: boolean): void {
  const order = tabOrder()
  const active = document.activeElement
  order[nextIndex(order.length, active instanceof HTMLElement ? order.indexOf(active) : -1, reverse)]?.focus()
}
