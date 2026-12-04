// The functions of ETH_NET_0_1 answered through the verifier host's requests to Ethereum (the reads of the module and `sendRawTransaction`), for the stand-in a test build's
// suite puts in front of the rows (`../fixture-node.ts`): no row of the build answers these codes this way. The functions, the shapes of their replies and what a failed
// reply means to an asker are `eth-answers.ts`'s, which the package that answers the same codes as a page shares.

import { fail } from '../../../broker/errors.js'
import type { EthRpcReply, EthTestNetwork } from '../../../protocols/verifier-host/protocol.js'
import type { CodeProvider } from '../standard-router.js'
import { failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'
import { NET_FUNCTIONS, UNPROVEN_HISTORY, failureOf, outcomeOf } from './eth-answers.js'
import { countedLogRead } from './log-reads.js'

export { NET_FUNCTIONS } from './eth-answers.js'
export type { EthFunction } from './eth-answers.js'

/** The test networks' codes, which this provider answers beside `ETH_NET_0_1` (`browserOnly`: only the wallet and the payments ask them), and the network of the host each is read on. */
const TEST_NETWORK_OF: Readonly<Record<string, EthTestNetwork>> = { SEPOLIA_NET_0_1: 'sepolia', HOODI_NET_0_1: 'hoodi' }

type Args = readonly unknown[]

/** Throws what a failed reply of the host means to a page. */
export function failedAs (fn: string, reply: Extract<EthRpcReply, { ok: false }>): never {
  const { code, words } = failureOf(fn, reply)
  return failedWith(code, words)
}

/**
 * A send's reply (`eth-answers.ts` says what each failure means). A host that stays silent is a `timeout`: the page reads the transaction by its hash.
 */
export async function sent (ask: () => Promise<EthRpcReply>): Promise<unknown> {
  let reply: EthRpcReply
  try {
    reply = await ask()
  } catch {
    throw fail('timeout', 'the call took too long')
  }
  const outcome = outcomeOf('sendRawTransaction', reply)
  if (outcome.ok) return outcome.value
  if (outcome.failure.code === 'timeout') throw fail('timeout', 'the call took too long')
  return failedWith(outcome.failure.code, outcome.failure.words)
}

export function createEthNetProvider (verifier: Pick<BuiltinVerifier, 'verifierEthRpc'>, env: BuiltinEnvironment): CodeProvider {
  return {
    id: 'fixture-ethereum-net',
    name: 'Ethereum test node',
    where: 'this computer',
    codes: ['ETH_NET_0_1', ...Object.keys(TEST_NETWORK_OF)],
    servesTunnel: true,
    async call (code, fn, args, context) {
      const read = Object.hasOwn(NET_FUNCTIONS, fn) ? NET_FUNCTIONS[fn] : undefined
      if (read === undefined) throw fail('unavailable', 'no provider can answer this call now')
      // A nested read (a price) is made as the browser for a party: the route is that party's, never the browser's direct one.
      const parties = servedForHost(env, context)
      const { sender, tunnel } = parties
      const origin = routeOriginOf(parties) ?? parties.caller
      const { method, params, ccipRead } = read.request(args)
      // Older history is answered by the servers only for a caller that asked `'with'`: one that did not, or that asked `'only'`, is answered as ever, by what the client proves.
      const history = context.proof === 'with' && UNPROVEN_HISTORY.has(fn)
      const network = Object.hasOwn(TEST_NETWORK_OF, code) ? TEST_NETWORK_OF[code] : undefined
      const ask = async (): Promise<EthRpcReply> => await verifier.verifierEthRpc(origin, method, params, msLeft(env, context), ccipRead, context.signal, network, sender, tunnel, history)
      if (fn === 'sendRawTransaction') return await sent(ask)
      const reply = fn === 'getLogs' ? await countedLogRead(env.noteLogRead, 'ethereum', ask) : await ask()
      // What the client checked of this very answer, said as an installed node says it: the router hands it to a caller that asked for proof and to no other.
      if (reply.ok && reply.answeredBy.proven) context.prove?.(reply.answeredBy.block)
      const outcome = outcomeOf(fn, reply)
      return outcome.ok ? outcome.value : failedWith(outcome.failure.code, outcome.failure.words)
    }
  }
}

export type { ProvenRead, ProvenReadOptions } from '../routed-proven-read.js'
