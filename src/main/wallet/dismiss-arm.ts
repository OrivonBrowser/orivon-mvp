// The two presses of a Dismiss that drops a hold against paying twice (a send that may still arrive, a payment that holds its address), or a watch that takes coins back, decided in main as the confirm sheet decides its pair
// (`confirm-gate.ts`): a page that sends `dismiss` alone, a double-click or a held key never reaches the second. Pure over a clock, so it is tested without a window.
//
// The first press arms one item. A second press counts only once `DISMISS_GAP_MS` has passed since the arm, so that a person who has not stopped clicking never reaches
// it, and only within `DISMISS_ARM_MS`, so that an arm left behind does not wait for a later press. A press that comes sooner starts the pair over. An item that leaves the
// panel or changes in any way is disarmed: the words the person read were about the item as it was.
import { GUARD_MS } from '../shell/question/question-spec.js'
import type { PaymentItemView, PaymentsView } from './wallet-popover-view.js'

/** The shortest time between the two presses of a pair: as long as the confirm sheet's guard. */
export const DISMISS_GAP_MS = GUARD_MS

/** How long an arm waits for its second press; the other two-press buttons of the shell wait four seconds. */
export const DISMISS_ARM_MS = 4_000

/** What a press of Dismiss comes to: it is honoured, it started (or restarted) the pair, or nothing was armed for it. */
export type DismissPress = 'dismiss' | 'early' | 'unarmed'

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

interface Armed {
  at: number
  /** The item as it was drawn: any change to it disarms. */
  readonly seen: string
}

const offersDismiss = (item: PaymentItemView): boolean => item.actions.includes('dismiss') && item.dismissRisk !== undefined

export function createDismissArm (now: () => number): DismissArm {
  const armed = new Map<string, Armed>()
  const stale = (each: Armed, item: PaymentItemView | undefined): boolean => item === undefined || JSON.stringify(item) !== each.seen || now() - each.at >= DISMISS_ARM_MS
  const sync = (items: readonly PaymentItemView[]): void => {
    for (const [id, each] of armed) if (stale(each, items.find((candidate) => candidate.id === id))) armed.delete(id)
  }
  return {
    arm (item) {
      if (!offersDismiss(item)) return false
      armed.set(item.id, { at: now(), seen: JSON.stringify(item) })
      return true
    },
    press (item) {
      if (item.dismissRisk === undefined) return 'dismiss'
      const first = armed.get(item.id)
      if (first === undefined) return 'unarmed'
      if (stale(first, item)) { armed.delete(item.id); return 'unarmed' }
      if (now() - first.at < DISMISS_GAP_MS) { first.at = now(); return 'early' }
      armed.delete(item.id)
      return 'dismiss'
    },
    sync,
    mark (view) {
      sync(view.items)
      return armed.size === 0 ? view : { ...view, items: view.items.map((item) => armed.has(item.id) ? { ...item, dismissArmed: true as const } : item) }
    },
    nextExpiry: () => armed.size === 0 ? undefined : Math.min(...[...armed.values()].map((each) => each.at)) + DISMISS_ARM_MS
  }
}
