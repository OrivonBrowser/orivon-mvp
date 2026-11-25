// SWARM_0_1 and the read group of SWARM_0_2 and SWARM_0_3 answered by the Swarm node Orivon ships, in the space of the caller that asked.

import { fail } from '../../../broker/errors.js'
import type { CodeProvider } from '../standard-router.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const SWARM_PROVIDER_ID = 'builtin-swarm'

export function createSwarmProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment): CodeProvider {
  return {
    id: SWARM_PROVIDER_ID,
    name: "Orivon's Swarm node",
    where: 'this computer',
    codes: ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3'],
    groups: { SWARM_0_2: ['read'], SWARM_0_3: ['read'] },
    async call (code, fn, args, context) {
      if (fn !== 'get' && !(fn === 'feedGet' && code === 'SWARM_0_3')) throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      if (fn === 'feedGet') {
        const read = await verifier.verifierSwarmFeedGet(parties.caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, msLeft(env, context), routeOriginOf(parties), context.signal, parties.sender)
        return read.ok ? read.bytes : failedWith(codeFailureCode(read.failure))
      }
      const reply = await verifier.verifierSwarmGet(parties.caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, msLeft(env, context), routeOriginOf(parties), context.signal, parties.sender)
      return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
    }
  }
}
