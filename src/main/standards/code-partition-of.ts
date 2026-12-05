// The space the browser stamps for the site a hosted integration's call serves, handed on as `IntegrationCallContext.partition` (`hostedPartitionOf`: the site at the root of a chain, none for a
// call the browser or an integration made on its own behalf). A function that writes through a module that reaches a store of files is recorded as a keep before the stamp goes out, so Delete
// finds the site again and lets go of what the integration kept for it, as it did for what the browser's own provider kept.

import type { ServedParties } from './standard-router.js'
import { isStorageModule } from '../consent/code-grant-facts.js'
import type { BuiltinVerifier } from './builtin-providers/environment.js'
import { hostedPartitionOf } from './hosted-partition.js'

export function codePartitionOf (verifier: Pick<BuiltinVerifier, 'verifierCodePartition'>, log: (line: string) => void): (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined {
  return (parties, call) => hostedPartitionOf((principal, origin, sender) => verifier.verifierCodePartition(principal, origin, sender, call.writes && isStorageModule(call.code)), log)(parties)
}
