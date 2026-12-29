// Holds a page's redraws while a mouse button is down. A click goes to the node that is under both the press and the release, so a
// redraw between the two loses it: a press that takes the keyboard from a field sends what was typed, and the answer redraws the page
// before the person has let go.
import type { RedrawGate, Release } from './redraw-gate.js'

/** The left and the middle button. The right one opens a menu that can take its release. */
const CLICKING_BUTTONS = 1 | 4

const CAPTURE = { capture: true }

/** Holds `gate` from each press to its release; what waited is drawn once the click has been handled. Returns what stops it. */
export function holdWhilePressed (gate: RedrawGate, page: Window = window): () => void {
  let release: Release | undefined
  const end = (): void => {
    const pressed = release
    release = undefined
    // The click follows the release in the same task: what waited, drawn now, would still take its node away. A redraw the click
    // itself asks for is not held, so the page shows the answer to a click as soon as the click is over.
    pressed?.((flush) => { setTimeout(flush) })
  }
  const onPress = (event: PointerEvent): void => {
    if ((event.buttons & CLICKING_BUTTONS) !== 0) release ??= gate.hold()
  }
  // A release another surface took (a native menu, a list the browser draws) shows as a move with no button down.
  const onMove = (event: PointerEvent): void => {
    if ((event.buttons & CLICKING_BUTTONS) === 0) end()
  }
  page.addEventListener('pointerdown', onPress, CAPTURE)
  page.addEventListener('pointermove', onMove, CAPTURE)
  page.addEventListener('pointerup', end, CAPTURE)
  page.addEventListener('pointercancel', end, CAPTURE)
  page.addEventListener('blur', end)
  return () => {
    page.removeEventListener('pointerdown', onPress, CAPTURE)
    page.removeEventListener('pointermove', onMove, CAPTURE)
    page.removeEventListener('pointerup', end, CAPTURE)
    page.removeEventListener('pointercancel', end, CAPTURE)
    page.removeEventListener('blur', end)
    end()
  }
}
