// Who pays for an answer, and the one rule the router keeps about it: a call never moves, unasked, from a provider the person pays for
// with a plan to one they pay for request by request. Plain TypeScript; the router asks it, the Models page shows the setting.

/** How the person pays for a provider's answers. A provider that costs nothing counted (a server on the person's own machine) is `none`. */
export type Billing = 'subscription' | 'per-request' | 'none'

/** The providers of one call, in the person's order, as the rule sees them. */
export interface PaymentWalk {
  /** Whether the provider may be asked now. */
  passes (provider: { readonly billing?: Billing }): boolean
  /** The provider could not answer; if the person's plan was behind it, per-request providers stop passing unless the person allowed them. */
  missed (provider: { readonly billing?: Billing }): void
}

/** `allowPerRequest` is the person's setting, read when a provider is considered, since the person may change it while a call waits. */
export function paymentWalk (allowPerRequest: () => boolean): PaymentWalk {
  let planMissed = false
  return {
    passes: (provider) => !(planMissed && provider.billing === 'per-request' && !allowPerRequest()),
    missed: (provider) => { if (provider.billing === 'subscription') planMissed = true }
  }
}
