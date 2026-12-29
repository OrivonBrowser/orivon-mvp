// When the buttons of a confirmation may answer. Pure over a clock: no `electron`, so the rules a stray click, a
// habitual double-click or a held key must not get past are unit-tested without a window.
//
// Confirm answers only after the sheet has been drawn for GUARD_MS and the keyboard has been quiet for as long; a press
// inside that time starts it over, so a run of clicks meant for the page never reaches an answer. A
// high or severe confirmation needs two presses: a second one counts only after MIN_SECOND_PRESS_MS from the first
// and inside DOUBLE_PRESS_MS, a press that comes sooner starts the pair over, and a held key's repeats never count.
import { createKeyQuiet } from '../../overlays/key-quiet.js'
import type { OverlayKey } from '../../overlays/overlay-types.js'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../question/question-spec.js'

/**
 * The shortest time between the two presses of a pair. As long as the guard, so that a click followed by Enter
 * anywhere inside the guard cannot be the pair, and a person who has not stopped clicking never reaches it.
 */
export const MIN_SECOND_PRESS_MS = GUARD_MS

/** What a press of Confirm came to: it answers, it is the first of a pair (or restarts one), or it is ignored. */
export type ConfirmPress = 'answer' | 'first' | 'ignored'

export interface ConfirmGate {
  /** A sheet is on its way to the screen (also a re-show after a tab switch): nothing answers until it has drawn. */
  show: () => void
  /** The page reported the sheet in its document: the guard counts from now. */
  drawn: () => void
  /** The sheet moved under the pointer, the window came back or the body took a key: the guard starts over and a pending first press is forgotten. */
  rearm: () => void
  /** A key pressed in the sheet before its page sees it; true drops it. */
  key: (key: OverlayKey) => boolean
  confirm: () => ConfirmPress
  reject: () => 'answer' | 'ignored'
  /** The Cancel of the sheet that waits for the Account: ignored until the guard has run since the sheet began to wait (`rearm`), so the click that pressed Confirm cannot also cancel it. */
  cancel: () => 'answer' | 'ignored'
}

export function createConfirmGate (options: { now: () => number, doublePress: boolean }): ConfirmGate {
  const { now } = options
  const keys = createKeyQuiet(now)
  let armedAt: number | null = null
  let first: number | null = null

  const guarded = (): boolean => armedAt !== null && now() - armedAt >= GUARD_MS

  return {
    show: () => { armedAt = null; first = null; keys.reset() },
    drawn: () => { if (armedAt === null) armedAt = now() },
    rearm: () => { if (armedAt !== null) armedAt = now(); first = null },
    key: (key) => {
      // Enter and Space press the focused button; any other key leaves a pending first press behind.
      if (key.key !== 'Enter' && key.key !== ' ') first = null
      if (key.isAutoRepeat) first = null
      return keys.onKey(key)
    },
    confirm: () => {
      if (!guarded()) {
        if (armedAt !== null) armedAt = now()
        return 'ignored'
      }
      if (keys.quietFor() < GUARD_MS) return 'ignored'
      if (!options.doublePress) return 'answer'
      const at = now()
      if (first === null || at - first > DOUBLE_PRESS_MS || at - first < MIN_SECOND_PRESS_MS) {
        first = at
        return 'first'
      }
      first = null
      return 'answer'
    },
    reject: () => guarded() ? 'answer' : 'ignored',
    cancel: () => guarded() ? 'answer' : 'ignored'
  }
}
