// SWARM_0_1 and the read group of SWARM_0_2 answered by the Swarm node Orivon ships, in the space of the caller that asked.

import { fail } from '../../../broker/errors.js'
import type { CodeProvider } from '../standard-router.js'
import { admitReference } from './composed-reads.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const SWARM_PROVIDER_ID = 'builtin-swarm'

export function createSwarmProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment): CodeProvider {
  return {
    id: SWARM_PROVIDER_ID,
    name: "Orivon's Swarm node",
    where: 'this computer',
    codes: ['SWARM_0_1', 'SWARM_0_2'],
    groups: { SWARM_0_2: ['read'] },
    async call (_code, fn, args, context) {
      if (fn !== 'get') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      await admitReference(env, parties, context, 'swarm', args[0], args[1])
      const reply = await verifier.verifierSwarmGet(parties.caller, args[0] as string, args[1] as string | undefined, MAX_READ_BYTES, msLeft(env, context), routeOriginOf(parties), context.signal, parties.sender)
      return reply.ok ? reply.bytes : failedWith(codeFailureCode(reply.failure))
    }
  }
}
