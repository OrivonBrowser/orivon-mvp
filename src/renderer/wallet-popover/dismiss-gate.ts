// Dismiss of a payment that drops a hold against paying twice, or a watch that takes coins back, is made by a second press: the first only asks.

/** What a press of Dismiss comes to: `arm` shows the risk and waits for the second press, `dismiss` sends it. */
export type DismissStep = 'arm' | 'dismiss'

/**
 * One press of Dismiss on `item`. An item that carries no risk is dismissed at once; one that does is armed by the first press (its id is added to `armed`) and dismissed by the
 * second, which takes the id out again.
 */
export function pressDismiss (armed: Set<string>, item: { readonly id: string, readonly dismissRisk?: string }): DismissStep {
  if (item.dismissRisk === undefined) return 'dismiss'
  if (!armed.has(item.id)) { armed.add(item.id); return 'arm' }
  armed.delete(item.id)
  return 'dismiss'
}
