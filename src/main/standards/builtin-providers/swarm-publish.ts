// SWARM_0_2's and SWARM_0_3's publish group answered by the browser itself, for the site that asked: a folder it keeps, uploaded from this computer to the Swarm
// node after the check before publishing and the person's yes, and the feeds that give it a lasting address, signed by a key only this browser holds.
// It is registered as a core provider, so the router asks it and no installed integration, whichever integrations declare SWARM_0_2 or SWARM_0_3: the order of
// those checks is the browser's own business (`../../../packages/swarm/main/publishing/`), and a provider that skipped them would upload what the person never saw.

import { fail } from '../../../broker/errors.js'
import { canonicalCid } from '../../../protocols/ipfs/names.js'
import type { SwarmPublisher } from '../../../packages/swarm/main/index.js'
import { failedSaying } from '../failure-words.js'
import type { CodeProvider } from '../standard-router.js'
import { msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment } from './environment.js'

export const SWARM_PUBLISH_PROVIDER_ID = 'builtin-swarm-publish'
/** What this code's `upload` answers: the folder is handed over as files by the newer code. */
export const OLD_UPLOAD_WORDS = 'Swarm takes the files themselves now: use SWARM_0_4 uploadBegin, uploadChunk, upload.'

export function createSwarmPublishProvider (publisher: SwarmPublisher, env: BuiltinEnvironment): CodeProvider {
  return {
    id: SWARM_PUBLISH_PROVIDER_ID,
    name: "Orivon's Swarm publishing",
    where: 'this computer',
    codes: ['SWARM_0_2', 'SWARM_0_3'],
    groups: { SWARM_0_2: ['publish'], SWARM_0_3: ['publish'] },
    async call (code, fn, args, context) {
      if (code !== 'SWARM_0_2' && code !== 'SWARM_0_3') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const call = { caller: parties.caller, origin: routeOriginOf(parties), sender: parties.sender, ms: msLeft(env, context), signal: context.signal }
      switch (fn) {
        // Swarm takes the files themselves under SWARM_0_4: an address of IPFS content is never sent to it.
        case 'upload': throw canonicalCid(args[0] as string) === undefined ? fail('invalid', 'the request was refused') : failedSaying(OLD_UPLOAD_WORDS)
        case 'feedCreate': return await publisher.feedCreate(call, args[0] as string)
        case 'feedUpdate': return await publisher.feedUpdate(call, args[0] as string, args[1] as string)
        case 'batches': return await publisher.batches(call)
        default: throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
