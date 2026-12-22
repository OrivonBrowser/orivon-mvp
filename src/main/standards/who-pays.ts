// Who pays for an answer, and the one rule the router keeps about it: a call never moves, unasked, from a provider the person pays for
// with a plan to one they pay for request by request: once a plan could not answer, only another plan or a provider that says it costs nothing is asked,
// so a provider that does not say how it is paid is not either. Plain TypeScript; the router asks it.

/** How the person pays for a provider's answers. A provider that costs nothing counted (a server on the person's own machine) is `none`. */
export type Billing = 'subscription' | 'per-request' | 'none'

/** The providers of one call, in the person's order, as the rule sees them. */
export interface PaymentWalk {
  /** Whether the provider may be asked now. */
  passes (provider: { readonly billing?: Billing }): boolean
  /** The provider could not answer; if the person's plan was behind it, only plans and free providers pass from then on. */
  missed (provider: { readonly billing?: Billing }): void
}

export function paymentWalk (): PaymentWalk {
  let planMissed = false
  return {
    passes: (provider) => !planMissed || provider.billing === 'subscription' || provider.billing === 'none',
    missed: (provider) => { if (provider.billing === 'subscription') planMissed = true }
  }
}
