// The row the page provides for `SWARM_0_1` while the node's reads are not its own: a call starts the node, and is answered `unavailable` so the router goes on to the next provider.
// What the standard says of the arguments still holds first: a reference that is no reference is refused as `invalid` before anything starts, as every provider of the code answers it.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'

/** A Swarm reference is 64 hexadecimal characters, or 128 for an encrypted one. */
const REFERENCE = /^(?:[0-9a-fA-F]{64}){1,2}$/

/** A function the page provides is called with the call's context first, then the arguments the asker gave. */
export function swarmWakeRow (host: Pick<OrivonIntegrationHost, 'refusal' | 'unavailable'>, wake: () => Promise<void>): { readonly get: (context: unknown, reference: unknown) => Promise<never> } {
  return {
    get: async (_context, reference) => {
      if (typeof reference !== 'string' || !REFERENCE.test(reference)) throw host.refusal('a Swarm reference is 64 hexadecimal characters, or 128 for an encrypted one')
      await wake()
      throw host.unavailable('the Swarm node is starting')
    }
  }
}
