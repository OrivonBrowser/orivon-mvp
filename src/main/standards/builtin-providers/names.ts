// NAMES_0_1 and NAMES_0_2 answered for `.eth` by the ENS resolver Orivon ships. `resolve` goes through the verifier host: the records of the
// name read as a load of it reads them, with the node that answered and whether it proved the answer. The host takes the name and nothing else
// of the call, so a site that may look up names gets records and no way to make an Ethereum read of its own choosing. `setRecord` is
// `../../names/`: the person's wallet signs the change and the person's Ethereum code broadcasts it.

import { fail } from '../../../broker/errors.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/ens/offchain-words.js'
import { ENS_NAME } from '../../integrations/builtins/name-resolution.js'
import type { NameRecords } from '../../names/name-records.js'
import type { CodeProvider } from '../standard-router.js'
import { agentServed, codeFailureCode, failedWith, msLeft, protocolServed, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const ENS_PROVIDER_ID = 'builtin-ens'

/** The principal whose request the whole chain serves: the party the call is for, else its caller. */
const rootOf = (parties: { readonly caller: string, readonly onBehalfOf?: string }): string => parties.onBehalfOf ?? parties.caller

/** `changes` makes `setRecord` work; without it `setRecord` is unavailable. */
export function createEnsNamesProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment, changes?: NameRecords): CodeProvider {
  return {
    id: ENS_PROVIDER_ID,
    name: ENS_NAME,
    where: 'this computer',
    codes: ['NAMES_0_1', 'NAMES_0_2'],
    keys: ['.eth'],
    async call (code, fn, args, context) {
      if (fn === 'setRecord' && code === 'NAMES_0_2' && changes !== undefined) {
        const parties = servedForHost(env, context)
        const call = { caller: parties.caller, root: rootOf(parties), origin: routeOriginOf(parties), sender: parties.sender, depth: context.depth, deadlineAt: context.deadlineAt, signal: context.signal }
        return await changes.setRecord(call, args[0] as string, args[1] as string, args[2] as string)
      }
      if (fn !== 'resolve') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const lookup = [routeOriginOf(parties) ?? parties.caller, args[0] as string, msLeft(env, context), context.signal, parties.sender] as const
      // The name an AI agent looks up is the model's choice, and the name a protocol integration looks up is whatever an address wrote, so a name answered by a server its resolver names gets no request: that server would be sent what the model or the address put in the name.
      const followsNoOffchain = agentServed(env, parties) !== undefined || protocolServed(env, parties) !== undefined
      const reply = followsNoOffchain ? await verifier.verifierNameRecords(...lookup, false) : await verifier.verifierNameRecords(...lookup)
      if (!reply.ok) {
        const refused = reply.failure === 'unavailable' && reply.reason === OFFCHAIN_NOT_FOLLOWED
        env.noteNameLookup?.(refused ? 'refusedOffchain' : 'failed')
        return refused ? failedWith('unavailable', OFFCHAIN_NOT_FOLLOWED) : failedWith(codeFailureCode(reply.failure))
      }
      env.noteNameLookup?.('answered')
      // Rebuilt field by field: what the page is handed is the module's shape and not whatever else a reply carried. NAMES_0_1's record types were fixed before
      // `web3` was one, so a caller of that code is told of no such record.
      const { ownerDefault, records, provenance } = reply
      return {
        ownerDefault: ownerDefault === null ? null : { type: ownerDefault.type, value: ownerDefault.value },
        records: records.filter((record) => code !== 'NAMES_0_1' || record.type !== 'web3').map((record) => ({ type: record.type, value: record.value })),
        provenance: { by: provenance.by, proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) }
      }
    }
  }
}
