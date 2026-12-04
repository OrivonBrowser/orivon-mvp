// NAMES_0_1, NAMES_0_2, NAMES_PAY_0_1 and NAMES_OWNER_0_1 answered for `.eth` by the ENS resolver Orivon ships. `resolve` goes through the verifier host: the records of the
// name read as a load of it reads them, with the node that answered and whether it proved the answer. `payTo` goes through it too: the account the name is
// paid to on one coin, with the same two facts, and so does `owner`: the account that controls the name, which is proven only when the host proved every part of its answer. The host takes the name (and the coin) and nothing else of the call, so a site that may look up names gets
// records and accounts and no way to make an Ethereum read of its own choosing. `setRecord` is `../../names/`: the person's wallet signs the change and the
// person's Ethereum code broadcasts it. The `.og` row's provider answers no code: the host resolves `.og` names for a load only.

import { fail } from '../../../broker/errors.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../../protocols/resolution/pay-to-words.js'
import { ENS_NAME, OG_NAME } from '../../integrations/builtins/name-resolution.js'
import type { NameRecords } from '../../names/name-records.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'
import { agentServed, codeFailureCode, failedWith, msLeft, protocolServed, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const ENS_PROVIDER_ID = 'builtin-ens'
/** The provider behind the `.og` row: it answers no code, since the verifier host resolves `.og` names by itself and sites get no lookup of them. */
export const OG_PROVIDER_ID = 'builtin-og'
/** The providers whose rows the verifier host answers with resolvers of its own, never through main. */
export const HOST_NAME_PROVIDERS: ReadonlySet<string> = new Set([ENS_PROVIDER_ID, OG_PROVIDER_ID])

/** The principal whose request the whole chain serves: the party the call is for, else its caller. */
const rootOf = (parties: { readonly caller: string, readonly onBehalfOf?: string }): string => parties.onBehalfOf ?? parties.caller

/**
 * The name an AI agent looks up is the model's choice, and the name a protocol integration looks up is whatever an address wrote, so a name answered by a server its
 * resolver names gets no request: that server would be sent what the model or the address put in the name.
 */
const followsNoOffchain = (env: BuiltinEnvironment, parties: ServedParties): boolean => agentServed(env, parties) !== undefined || protocolServed(env, parties) !== undefined

/**
 * The account the name is paid to on the coin. A failure of the host is what a lookup of records says: a refusal is `invalid`, a size limit `limit`, any other
 * `unavailable`, and a page is told why only for the two reasons it can act on (a name answered off the chain, a record that is no account of the coin).
 */
async function payTo (verifier: BuiltinVerifier, env: BuiltinEnvironment, args: readonly unknown[], context: ProviderContext): Promise<unknown> {
  const parties = servedForHost(env, context)
  const lookup = [routeOriginOf(parties) ?? parties.caller, args[0] as string, args[1] as number, msLeft(env, context), context.signal, parties.sender] as const
  const reply = followsNoOffchain(env, parties) ? await verifier.verifierNamePayTo(...lookup, false) : await verifier.verifierNamePayTo(...lookup)
  if (!reply.ok) {
    const words = reply.failure === 'unavailable' && (reply.reason === OFFCHAIN_NOT_FOLLOWED || reply.reason === RECORD_NOT_AN_ACCOUNT) ? reply.reason : undefined
    env.noteNameLookup?.(words === OFFCHAIN_NOT_FOLLOWED ? 'refusedOffchain' : 'failed')
    return failedWith(codeFailureCode(reply.failure), words)
  }
  env.noteNameLookup?.('answered')
  const { recipient, provenance } = reply
  return { recipient, provenance: { by: provenance.by, proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) } }
}

/**
 * The account that controls the name, as the module writes an answer: in lower case, with who answered and whether the host proved it. A name that holds no owner is an
 * answer, not a failure; any other failure of the host is what a lookup of records says.
 */
async function owner (verifier: BuiltinVerifier, env: BuiltinEnvironment, args: readonly unknown[], context: ProviderContext): Promise<unknown> {
  const parties = servedForHost(env, context)
  const reply = await verifier.verifierNameOwner(routeOriginOf(parties) ?? parties.caller, args[0] as string, msLeft(env, context), context.signal)
  if (!reply.ok) {
    if (reply.failure === 'not-found') {
      env.noteNameLookup?.('answered')
      return { owner: null, provenance: { by: 'Orivon', proven: false } }
    }
    env.noteNameLookup?.('failed')
    return failedWith(codeFailureCode(reply.failure))
  }
  env.noteNameLookup?.('answered')
  const { provenance } = reply
  return { owner: reply.owner.toLowerCase(), provenance: { by: provenance.by, proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) } }
}

/** The provider of the `.og` row: the verifier host resolves those names by itself, for a load, so it answers no code and a site gets no lookup of them. */
export function createOgNamesProvider (): CodeProvider {
  return {
    id: OG_PROVIDER_ID,
    name: OG_NAME,
    where: 'this computer',
    codes: [],
    keys: ['.og'],
    async call () { throw fail('unavailable', 'no provider can answer this call now') }
  }
}

/** `changes` makes `setRecord` work; without it `setRecord` is unavailable. */
export function createEnsNamesProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment, changes?: NameRecords): CodeProvider {
  return {
    id: ENS_PROVIDER_ID,
    name: ENS_NAME,
    where: 'this computer',
    codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'],
    keys: ['.eth'],
    async call (code, fn, args, context) {
      if (fn === 'payTo' && code === 'NAMES_PAY_0_1') return await payTo(verifier, env, args, context)
      if (fn === 'owner' && code === 'NAMES_OWNER_0_1') return await owner(verifier, env, args, context)
      if (fn === 'setRecord' && code === 'NAMES_0_2' && changes !== undefined) {
        const parties = servedForHost(env, context)
        const call = { caller: parties.caller, root: rootOf(parties), origin: routeOriginOf(parties), sender: parties.sender, depth: context.depth, deadlineAt: context.deadlineAt, signal: context.signal }
        return await changes.setRecord(call, args[0] as string, args[1] as string, args[2] as string)
      }
      if (fn !== 'resolve' || code === 'NAMES_PAY_0_1' || code === 'NAMES_OWNER_0_1') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const lookup = [routeOriginOf(parties) ?? parties.caller, args[0] as string, msLeft(env, context), context.signal, parties.sender] as const
      const reply = followsNoOffchain(env, parties) ? await verifier.verifierNameRecords(...lookup, false) : await verifier.verifierNameRecords(...lookup)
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
