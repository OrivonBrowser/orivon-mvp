// The two presses of a Dismiss that drops a hold against paying twice (a send that may still arrive, a payment that holds its address), or a watch that takes coins back, decided in main as the confirm sheet decides its pair
// (`confirm-gate.ts`): a page that sends `dismiss` alone, a double-click or a held key never reaches the second. Pure over a clock, so it is tested without a window.
//
// The first press arms one item. A second press counts only once `DISMISS_GAP_MS` has passed since the arm, so that a person who has not stopped clicking never reaches
// it, and only within `DISMISS_ARM_MS`, so that an arm left behind does not wait for a later press. A press that comes sooner starts the pair over. An item that leaves the
// panel or changes in any way is disarmed: the words the person read were about the item as it was. The pair itself (`createPairArm`) is kept apart from the item, so the
// Let go of a hold, which the payments keep, takes its two presses the same way.
import { GUARD_MS } from '../shell/question/question-spec.js'
import type { PaymentItemView, PaymentsView } from './wallet-popover-view.js'

/** The shortest time between the two presses of a pair: as long as the confirm sheet's guard. */
export const DISMISS_GAP_MS = GUARD_MS

/** How long an arm waits for its second press; the other two-press buttons of the shell wait four seconds. */
export const DISMISS_ARM_MS = 4_000

/** What a press of Dismiss comes to: it is honoured, it started (or restarted) the pair, or nothing was armed for it. */
export type DismissPress = 'dismiss' | 'early' | 'unarmed'

/** The timing of the pairs of presses of anything named by a key, each armed for what the person read (`seen`). */
export interface PairArm {
  /** Starts the pair of `key`, or starts it over, for the thing as it is drawn now. */
  arm: (key: string, seen: string) => void
  /** The press that follows an arm: honoured only once the gap has passed and before the arm ends, for the same thing; a press that comes sooner starts the pair over. */
  press: (key: string, seen: string) => DismissPress
  /** Whether the first press of `key` waits for its second. */
  armed: (key: string) => boolean
  disarm: (key: string) => void
  /** Disarms the pairs whose thing left (`undefined`), changed, or timed out; `seen` says what each is now. */
  sync: (seen: (key: string) => string | undefined) => void
  /** When the first arm will time out, or undefined when none is armed. */
  nextExpiry: () => number | undefined
}

interface Armed {
  at: number
  /** The thing as it was drawn: any change to it disarms. */
  readonly seen: string
}

export function createPairArm (now: () => number): PairArm {
  const armed = new Map<string, Armed>()
  const stale = (each: Armed, seen: string | undefined): boolean => seen !== each.seen || now() - each.at >= DISMISS_ARM_MS
  return {
    arm (key, seen) {
      armed.set(key, { at: now(), seen })
    },
    press (key, seen) {
      const first = armed.get(key)
      if (first === undefined) return 'unarmed'
      if (stale(first, seen)) { armed.delete(key); return 'unarmed' }
      if (now() - first.at < DISMISS_GAP_MS) { first.at = now(); return 'early' }
      armed.delete(key)
      return 'dismiss'
    },
    armed: (key) => armed.has(key),
    disarm (key) {
      armed.delete(key)
    },
    sync (seen) {
      for (const [key, each] of armed) if (stale(each, seen(key))) armed.delete(key)
    },
    nextExpiry: () => armed.size === 0 ? undefined : Math.min(...[...armed.values()].map((each) => each.at)) + DISMISS_ARM_MS
  }
}

export interface DismissArm {
  /** Arms the item when its Dismiss carries a risk to be read first; false when it does not, or when the item does not offer Dismiss. */
  arm: (item: PaymentItemView) => boolean
  /** The press of Dismiss on an item the panel offers it for. An item that carries no risk is dismissed at once; one that does only when armed long enough ago and not too long ago, and unchanged since. */
  press: (item: PaymentItemView) => DismissPress
  /** Disarms the items that left, changed or timed out. */
  sync: (items: readonly PaymentItemView[]) => void
  /** The view with `dismissArmed` set on each item that is armed. */
  mark: (view: PaymentsView) => PaymentsView
  /** When the first arm will time out, or undefined when none is armed. */
  nextExpiry: () => number | undefined
}

const offersDismiss = (item: PaymentItemView): boolean => item.actions.includes('dismiss') && item.dismissRisk !== undefined

export function createDismissArm (now: () => number): DismissArm {
  const pairs = createPairArm(now)
  const seenIn = (items: readonly PaymentItemView[]) => (id: string): string | undefined => {
    const item = items.find((candidate) => candidate.id === id)
    return item === undefined ? undefined : JSON.stringify(item)
  }
  return {
    arm (item) {
      if (!offersDismiss(item)) return false
      pairs.arm(item.id, JSON.stringify(item))
      return true
    },
    press (item) {
      return item.dismissRisk === undefined ? 'dismiss' : pairs.press(item.id, JSON.stringify(item))
    },
    sync: (items) => { pairs.sync(seenIn(items)) },
    mark (view) {
      pairs.sync(seenIn(view.items))
      return view.items.some((item) => pairs.armed(item.id)) ? { ...view, items: view.items.map((item) => pairs.armed(item.id) ? { ...item, dismissArmed: true as const } : item) } : view
    },
    nextExpiry: pairs.nextExpiry
  }
}
