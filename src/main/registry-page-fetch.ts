// The published slot behind `orivon.fetch`'s reader: a field of `SubsystemContext` read live by the control channel, written once by the installer of the page reads.
// Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { PageFetch } from '../broker/transport/control-ctx.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface PageFetchContext {
  /**
   * The reader behind `orivon.fetch`. Published once the shell exists, so a reader treats `undefined` as routine early in startup and reads it at the moment of the
   * call, as `../broker/transport/ipc.ts` does.
   */
  readonly pageFetch: PageFetch | undefined
}

export const pageFetchSlot = createPublishedSlot<PageFetch>('pageFetch', 'a second one would keep a second count of what is open for each page, and a page could spend both')

/** The one sanctioned way to set `ctx.pageFetch` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPageFetch (ctx: SubsystemContext, pageFetch: PageFetch): void {
  pageFetchSlot.publish(ctx, pageFetch)
}
