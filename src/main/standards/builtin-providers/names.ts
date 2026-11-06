// NAMES_0_1 answered for `.eth` by the ENS resolver Orivon ships, through the verifier host: the records of the name read as a load of it
// reads them, with the node that answered and whether it proved the answer. The host takes the name and nothing else of the call, so a
// site that may look up names gets records and no way to make an Ethereum read of its own choosing.

import { fail } from '../../../broker/errors.js'
import { ENS_NAME } from '../../integrations/builtins/name-resolution.js'
import type { CodeProvider } from '../standard-router.js'
import { codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const ENS_PROVIDER_ID = 'builtin-ens'

export function createEnsNamesProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment): CodeProvider {
  return {
    id: ENS_PROVIDER_ID,
    name: ENS_NAME,
    where: 'this computer',
    codes: ['NAMES_0_1'],
    keys: ['.eth'],
    async call (_code, fn, args, context) {
      if (fn !== 'resolve') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const reply = await verifier.verifierNameRecords(routeOriginOf(parties) ?? parties.caller, args[0] as string, msLeft(env, context), context.signal, parties.sender)
      if (!reply.ok) return failedWith(codeFailureCode(reply.failure))
      // Rebuilt field by field: what the page is handed is the module's shape and not whatever else a reply carried.
      const { ownerDefault, records, provenance } = reply
      return {
        ownerDefault: ownerDefault === null ? null : { type: ownerDefault.type, value: ownerDefault.value },
        records: records.map((record) => ({ type: record.type, value: record.value })),
        provenance: { by: provenance.by, proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) }
      }
    }
  }
}
