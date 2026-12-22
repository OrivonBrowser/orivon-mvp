// The published slot behind the record of the model calls the browser makes (those through the person's Claude Code): what Clear browsing data and a
// Delete of a site ask to forget. A slot beside `SubsystemContext` rather than a field of it; a reader asks `modelCallsSlot.get(ctx)` and treats `undefined` as
// no record. Tied to Electron through the context type; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface ModelCalls {
  /** Forgets the calls that began from `from` to `to`: the span the person's history forgot (infinities for all of it). */
  forgetCalls (from: number, to: number): void
  /** Forgets the calls of the site at `origin`, and of the integrations it offers: the person cleared that site's data. */
  forgetCallsOf (origin: string): void
  /** Told whenever a call is recorded or the record is cut. Returns the removal. */
  onActivity (listener: () => void): () => void
}

export const modelCallsSlot = createPublishedSlot<ModelCalls>('model calls', 'a second one would keep a second record of the calls, so a Delete of one site would forget only half of them')

/** The one sanctioned way to set the record of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishModelCalls (ctx: SubsystemContext, calls: ModelCalls): void {
  modelCallsSlot.publish(ctx, calls)
}
