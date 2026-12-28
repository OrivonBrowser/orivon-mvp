// The size of an extension's popup: its limits, and how a page that never says what it wants is measured.
export interface PopupSize { readonly width: number, readonly height: number }

export const POPUP_SMALLEST: PopupSize = { width: 25, height: 25 }
export const POPUP_LARGEST: PopupSize = { width: 800, height: 600 }
export const POPUP_UNMEASURED: PopupSize = { width: 320, height: 400 }
/** How long after the load, and then how far apart, a page with no preferred size is measured. */
export const MEASURE_DELAY_MS = 500
export const MEASURE_ATTEMPTS = 5

const bounded = (value: unknown, smallest: number, largest: number): number =>
  typeof value === 'number' && !Number.isNaN(value) ? Math.min(largest, Math.max(smallest, Math.floor(value))) : smallest

/** `size` inside the limits, in whole pixels. A missing number counts as the smallest. */
export function clampSize (size: { readonly width?: unknown, readonly height?: unknown } | null | undefined): PopupSize {
  return {
    width: bounded(size?.width, POPUP_SMALLEST.width, POPUP_LARGEST.width),
    height: bounded(size?.height, POPUP_SMALLEST.height, POPUP_LARGEST.height)
  }
}

/** The size a measurement gave, inside the limits; undefined when it says nothing usable. The page answers it, so nothing is assumed. */
export function measuredSize (answer: unknown): PopupSize | undefined {
  const size = answer as Partial<PopupSize> | null | undefined
  const usable = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value > 0
  return usable(size?.width) && usable(size?.height) ? clampSize(size) : undefined
}

/** Runs in the popup's page: the size its content wants, with the style of `<html>` put back afterwards. */
export const MEASURE_SCRIPT = `(() => {
  const html = document.documentElement
  const body = document.body
  const style = html.getAttribute('style')
  html.style.width = 'max-content'
  const rect = html.getBoundingClientRect()
  const size = {
    width: Math.ceil(Math.max(rect.width, html.scrollWidth, body ? body.scrollWidth : 0)),
    height: Math.ceil(Math.max(rect.height, html.scrollHeight, body ? body.scrollHeight : 0))
  }
  if (style === null) html.removeAttribute('style')
  else html.setAttribute('style', style)
  return size
})()`
