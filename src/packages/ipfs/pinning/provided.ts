// The functions of PINNING_0_1 as the page answers them: what core asks of the service the person chose (its name, what it holds of a folder, to keep one, to let it go) and what the package's GUI asks to
// set the connection up. Each function ends in a word and never in a throw, but for an argument that is no content id, which is a refusal. The token is in no answer.
import type { IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { PinningActs } from './pinning-service.js'
import type { ConnectInput, PinningSetup } from './pinning-setup.js'

export interface PinningProvidedDeps {
  readonly acts: PinningActs
  readonly setup: PinningSetup
  readonly refusal: OrivonIntegrationHost['refusal']
}

export function createPinningProvided ({ acts, setup, refusal }: PinningProvidedDeps): IntegrationImplementation {
  const canonical = (cid: unknown): string => {
    const found = typeof cid === 'string' ? canonicalCid(cid) : undefined
    if (found === undefined) throw refusal('not a content id')
    return found
  }
  const canonicalAll = (cids: unknown): string[] => {
    if (!Array.isArray(cids)) throw refusal('not a list of content ids')
    return cids.map(canonical)
  }
  return {
    name: async () => (await acts.name()) ?? null,

    states: async (context, cids) => {
      const asked = canonicalAll(cids)
      const read = await acts.states(asked, context.signal)
      return asked.map((cid) => {
        const reading = read.get(cid)
        return { cid, state: reading?.state ?? 'unknown', ...(reading?.reason === undefined ? {} : { reason: reading.reason }) }
      })
    },

    keep: async (context, cid, origins) => await acts.keep(canonical(cid), Array.isArray(origins) ? origins.filter((origin): origin is string => typeof origin === 'string') : [], context.signal),

    release: async (context, cids) => await acts.release(canonicalAll(cids), context.signal),

    view: async () => await setup.view(),

    connect: async (context, input) => {
      const { url, gateway, token } = (typeof input === 'object' && input !== null ? input : {}) as Partial<ConnectInput>
      return await setup.connect({ url: url ?? '', gateway: gateway ?? '', token: token ?? '' }, context.signal)
    },

    forget: async () => await setup.forget()
  }
}
