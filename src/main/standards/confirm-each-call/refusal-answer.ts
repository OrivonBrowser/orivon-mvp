// What a call the gate did not let through is answered with, when its function's result says a refusal as a verdict (`ConfirmedCall.refusal`): the person's Not now (or a closed
// question), as the verdict word `declined`. Pure over what it is given. A function whose result has no such choice, or not the word the refusal needs, is refused with an error as ever.
import type { ConfirmedCall } from '../../../standards/registry.js'

/** The value the call ends with, or undefined when the function's result cannot say this refusal. */
export function refusalAnswer (confirmed: ConfirmedCall): Readonly<Record<string, unknown>> | undefined {
  return confirmed.refusal?.verdicts.includes('declined') === true ? { verdict: 'declined' } : undefined
}
