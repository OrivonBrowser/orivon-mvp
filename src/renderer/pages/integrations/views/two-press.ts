// The two presses a removal and a way back ask for: the first arms the control for a few seconds, the second does it.
// The armed control is kept here, not in a view, so a redraw that lands while it waits draws it still armed.
import { armEnded } from '../../shared/armed.js'

const ARM_MS = 4_000

let armedKey: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let repaint: () => void = () => {}

/** The page's own redraw, called whenever the armed control changes so the buttons show it. */
export function onArmChange (listener: () => void): void {
  repaint = listener
}

export function isArmed (key: string): boolean {
  return armedKey === key
}

export function disarm (): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  if (armedKey === null) return
  armedKey = null
  repaint()
  armEnded()
}

export function arm (key: string): void {
  if (timer !== undefined) clearTimeout(timer)
  armedKey = key
  timer = setTimeout(disarm, ARM_MS)
  repaint()
}

/** The first press of `key` arms it; the second, within the time, runs `confirmed`. */
export function press (key: string, confirmed: () => void): void {
  if (armedKey !== key) { arm(key); return }
  disarm()
  confirmed()
}
