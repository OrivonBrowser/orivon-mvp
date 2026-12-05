// The space the browser stamps for a hosted integration's call, handed on as `IntegrationCallContext.partition` (`hostedPartitionOf`: the site's own, the pair's of the root and the integration
// inside its chain, an integration's own, none for a call the browser made for itself). A function that writes through a module that reaches a store of files is recorded as a keep before the
// stamp goes out, so Delete finds the site again and lets go of what the integration kept for it, as it did for what the browser's own provider kept.

import type { ServedParties } from './standard-router.js'
import { isStorageModule } from '../consent/code-grant-facts.js'
import type { BuiltinVerifier } from './builtin-providers/environment.js'
import { hostedPartitionOf } from './hosted-partition.js'

export function codePartitionOf (verifier: Pick<BuiltinVerifier, 'verifierCodePartition'>, log: (line: string) => void): (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined {
  const stamped = hostedPartitionOf(verifier.verifierCodePartition, log)
  return (parties, call) => stamped(parties, call.writes && isStorageModule(call.code))
}
