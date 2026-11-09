// Dismiss of a payment that drops a hold against paying twice, or a watch that takes coins back, is made by a second press: the first only asks. Main keeps the first
// press (`src/main/wallet/dismiss-arm.ts`) and says which items it armed; this only chooses which of the two commands a press sends.

/** What a press of Dismiss sends: `arm` the first press, asking main to show the risk and wait, or `dismiss`. */
export type DismissStep = 'arm' | 'dismiss'

/** One press of Dismiss on `item`. An item that carries no risk is dismissed at once; one that does is armed by the first press and dismissed by the press that follows it once main shows it armed. */
export function pressDismiss (item: { readonly dismissRisk?: string, readonly dismissArmed?: true }): DismissStep {
  return item.dismissRisk === undefined || item.dismissArmed === true ? 'dismiss' : 'arm'
}
