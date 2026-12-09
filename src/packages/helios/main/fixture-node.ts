// Test builds only: how Ethereum's node codes (`ETH_NET_0_1`, a test network's, `GNOSIS_NET_0_1`) are answered from the loopback JSON-RPC endpoint a suite gives in place of a node. The functions, the shapes
// of their replies and what a failed reply means to an asker are the package's own (`../integration/eth-answers.ts`), the ones its page answers the same codes with, so a stand-in and the page tell a
// caller the same thing. The answers come from the endpoint's word and nothing the endpoint checked, unless the suite names a block its answers about a contract's code and storage read as proven at.
// Core asks this through the list of the build's packages (`FIXTURE_NODE_KINDS`), and an ordinary build never builds it (`src/main/standards/fixture-node.ts`).
import { fail } from '../../../broker/errors.js'
import type { BuiltinEnvironment } from '../../../main/standards/builtin-providers/environment.js'
import { failedWith, msLeft, routeOriginOf, servedForHost } from '../../../main/standards/builtin-providers/environment.js'
import type { NoteLogRead } from '../../../main/standards/builtin-providers/log-reads.js'
import type { FixtureNode, FixtureNodeKind } from '../../../main/standards/fixture-node.js'
import type { CodeProvider } from '../../../main/standards/standard-router.js'
import { LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE } from '../integration/eth-rpc-params.js'
import { NET_FUNCTIONS, UNPROVEN_HISTORY, failureOf, outcomeOf } from '../integration/eth-answers.js'
import { answerEthRpc, fixtureEthSource } from '../integration/eth-rpc.js'
import type { EthRpcReply } from '../integration/eth-rpc.js'
import type { TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import type { EthTestNetwork } from '../../../protocols/verifier-host/protocol.js'

/** The codes a stand-in answers: Ethereum's, the test networks' (`browserOnly`: only the wallet and the payments ask them) and Gnosis Chain's. */
const CODES: readonly string[] = ['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1', 'GNOSIS_NET_0_1']

/** The network of the node each test network's code is read on. */
const TEST_NETWORK_OF: Readonly<Record<string, EthTestNetwork>> = { SEPOLIA_NET_0_1: 'sepolia', HOODI_NET_0_1: 'hoodi' }

/** The only reads of a stand-in a suite may make provable: the ones a contract's code and its implementation slot are read with. */
const PROVABLE_BY_FIXTURE: ReadonlySet<string> = new Set(['eth_getCode', 'eth_getStorageAt'])

/** One request for a read of the node: the positional form of a read made for a page at `origin`, which the stand-in answers from its endpoint. */
export type NodeAsk = (origin: string, method: string, params: readonly unknown[], deadlineMs: number, ccipRead?: boolean, signal?: AbortSignal, network?: EthTestNetwork, webContentsId?: number, tunnel?: TunnelRoute, unprovenHistory?: boolean) => Promise<EthRpcReply>

/** `reply` with the stand-in's answer to a read of code or of storage on mainnet marked as proven at `block`; any other reply as it is. */
export function provenAt (method: string, reply: EthRpcReply, block: number): EthRpcReply {
  if (!reply.ok || reply.answeredBy.provider !== 'fixture' || reply.answeredBy.network !== undefined || !PROVABLE_BY_FIXTURE.has(method)) return reply
  return { ...reply, answeredBy: { ...reply.answeredBy, proven: true, block } }
}

/** How a reply to a log query ended, for the report's counts. */
export function logReadOutcome (reply: EthRpcReply): 'answered' | 'split' | 'tooWide' | 'tooSlow' | 'tooLarge' | 'failed' {
  if (reply.ok) return (reply.answeredBy.pieces ?? 1) > 1 ? 'split' : 'answered'
  if (reply.failure !== 'refused') return 'failed'
  if (reply.reason.includes(LOG_RANGE_TOO_WIDE)) return 'tooWide'
  if (reply.reason.includes(LOG_RANGE_TOO_SLOW)) return 'tooSlow'
  if (reply.reason.includes(LOG_RANGE_TOO_LARGE)) return 'tooLarge'
  return 'failed'
}

/** Asks for the logs and notes how the read ended, whether the answer came or the ask itself failed. */
async function countedLogRead (note: NoteLogRead | undefined, ask: () => Promise<EthRpcReply>): Promise<EthRpcReply> {
  let reply: EthRpcReply
  try {
    reply = await ask()
  } catch (error) {
    note?.('ethereum', 'failed')
    throw error
  }
  note?.('ethereum', logReadOutcome(reply))
  return reply
}

/** Throws what a failed reply of a send means to a page. A node that stays silent is a `timeout`: the page reads the transaction by its hash. */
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

/** Throws what a failed reply means to a page, whatever function asked. */
export function failedAs (fn: string, reply: Extract<EthRpcReply, { ok: false }>): never {
  const { code, words } = failureOf(fn, reply)
  return failedWith(code, words)
}

/** The provider that answers the codes in `CODES` through `ask`, over the function table of the module. */
export function createChainStandIn (ask: NodeAsk, env: BuiltinEnvironment): CodeProvider {
  return {
    id: 'fixture-ethereum-net',
    name: 'Ethereum test node',
    where: 'this computer',
    codes: [...CODES],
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
      const asked = async (): Promise<EthRpcReply> => await ask(origin, method, params, msLeft(env, context), ccipRead, context.signal, network, sender, tunnel, history)
      if (fn === 'sendRawTransaction') return await sent(asked)
      const reply = fn === 'getLogs' ? await countedLogRead(env.noteLogRead, asked) : await asked()
      // What the client checked of this very answer, said as an installed node says it: the router hands it to a caller that asked for proof and to no other.
      if (reply.ok && reply.answeredBy.proven) context.prove?.(reply.answeredBy.block)
      const outcome = outcomeOf(fn, reply)
      return outcome.ok ? outcome.value : failedWith(outcome.failure.code, outcome.failure.words)
    }
  }
}

/** The request of a read for `node`, answered by its endpoint in the way the host answers one and marked proven at the block the suite named, if it named one. */
function askNode (node: FixtureNode): NodeAsk {
  const source = fixtureEthSource(node.endpoint, fetch)
  return async (_origin, method, params, deadlineMs, ccipRead, signal) => {
    const reply = await answerEthRpc({ kind: 'eth-rpc', method, params, deadlineMs, ...(ccipRead === false && { ccipRead }) }, source, signal)
    return node.provenBlock === undefined ? reply : provenAt(method, reply, node.provenBlock)
  }
}

/** The kind of stand-in for Ethereum's node codes, which core asks for each code a suite lists. */
export const CHAIN_FIXTURE_NODE: FixtureNodeKind = {
  answers: (code) => CODES.includes(code),
  provider: (node, env) => createChainStandIn(askNode(node), env)
}
