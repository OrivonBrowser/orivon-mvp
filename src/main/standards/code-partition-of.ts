// The space the browser stamps for the site a hosted integration's call serves, handed on as `IntegrationCallContext.partition`. A call the browser or an integration made on its own
// behalf serves no site and gets none. A function that writes through a module that reaches a store of files is recorded as a keep before the stamp goes out, so Delete finds the site
// again and lets go of what the integration kept for it, as it did for what the browser's own provider kept.

import type { ServedParties } from './standard-router.js'
import { isStorageModule } from '../consent/code-grant-facts.js'
import { routeOriginOf } from './builtin-providers/environment.js'
import type { BuiltinVerifier } from './builtin-providers/environment.js'

export function codePartitionOf (verifier: Pick<BuiltinVerifier, 'verifierCodePartition'>): (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined {
  return (parties, call) => parties.caller.startsWith('internal:') || parties.caller.startsWith('integration:')
    ? undefined
    : verifier.verifierCodePartition(parties.caller, routeOriginOf(parties), parties.sender, call.writes && isStorageModule(call.code))
}
