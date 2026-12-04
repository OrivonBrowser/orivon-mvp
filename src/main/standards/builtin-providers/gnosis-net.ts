// GNOSIS_NET_0_1 answered by the Gnosis Chain light client Orivon ships, through the verifier host's requests to the chain: the reads of the module and
// `sendRawTransaction`, which the host sends once to one execution server. The functions are the Ethereum ones' (`eth-net.ts`) over another chain, so the
// requests and the way each reply becomes what the module declares are theirs; what differs is the chain, and `call`, which follows no offchain lookup.

import { fail } from '../../../broker/errors.js'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { GNOSIS_LIGHT_CLIENT_NAME } from '../../integrations/builtins/network-nodes.js'
import type { CodeProvider } from '../standard-router.js'
import { msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'
import { failedAs, NET_FUNCTIONS, sent } from './eth-net.js'
import { bytes } from './eth-values.js'
import { countedLogRead } from './log-reads.js'

export const GNOSIS_NET_PROVIDER_ID = 'builtin-gnosis'
export const GNOSIS_NET_CODE = 'GNOSIS_NET_0_1'

/** The functions of the module: the ones of `ETH_NET_0_1` it declares, nothing else is asked of the host. */
const FUNCTIONS: ReadonlySet<string> = new Set(['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'call', 'getLogs', 'getTransactionReceipt', 'sendRawTransaction'])

/**
 * `call`'s two-way answer: a revert is an answer, and so is a revert that asks for an offchain lookup, which the call was told not to follow and which
 * the module reports in `revert` like any other.
 */
function callAnswer (reply: EthRpcReply): unknown {
  if (!reply.ok) {
    if (reply.failure === 'reverted') return { data: null, revert: bytes(reply.data ?? '0x') }
    return failedAs('call', reply)
  }
  return reply.offchainLookup === undefined ? { data: bytes(reply.result), revert: null } : { data: null, revert: bytes(reply.offchainLookup) }
}

export function createGnosisNetProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment): CodeProvider {
  return {
    id: GNOSIS_NET_PROVIDER_ID,
    name: GNOSIS_LIGHT_CLIENT_NAME,
    where: 'this computer',
    codes: [GNOSIS_NET_CODE],
    servesTunnel: true,
    ...(env.lightClientOff === undefined ? {} : { switchedOff: env.lightClientOff }),
    async call (_code, fn, args, context) {
      const read = FUNCTIONS.has(fn) ? NET_FUNCTIONS[fn] : undefined
      if (read === undefined) throw fail('unavailable', 'no provider can answer this call now')
      // A nested read is made as the browser for a party: the route is that party's, never the browser's direct one.
      const parties = servedForHost(env, context)
      const { sender, tunnel } = parties
      const origin = routeOriginOf(parties) ?? parties.caller
      const { method, params } = read.request(args)
      const ask = async (): Promise<EthRpcReply> => await verifier.verifierEthRpc(origin, method, params, msLeft(env, context), fn === 'call' ? false : undefined, context.signal, 'gnosis', sender, tunnel)
      if (fn === 'sendRawTransaction') return await sent(ask)
      const reply = fn === 'getLogs' ? await countedLogRead(env.noteLogRead, 'gnosis', ask) : await ask()
      if (fn === 'call') return callAnswer(reply)
      return reply.ok ? read.answer(reply.result) : failedAs(fn, reply)
    }
  }
}
