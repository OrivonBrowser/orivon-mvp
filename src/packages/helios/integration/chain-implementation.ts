// The functions of one Ethereum code (`ETH_NET_0_1`, or a test network's), over the source that answers its reads. Each function says which JSON-RPC method it asks and how the reply
// becomes what the module declares (`NET_FUNCTIONS`, shared with the browser's own provider), and the source is the light client: an answer it checked is said proven beside the
// answer, never inside it, and the router hands that to a caller that asked for proof. A failure is told the way the module reads it: a refusal the page makes (`invalid`, which ends
// the router's walk), a range or a count that is too large (`limit`, from `host.limit`: an error that only carries the code reads to the asker as any other failure), or a throw, which is `unavailable` for a read and `timeout` for the send.
import type { IntegrationCallContext, IntegrationFunction, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { UNPROVEN_HISTORY, NET_FUNCTIONS, outcomeOf } from './eth-answers.js'
import type { EthFailure } from './eth-answers.js'
import { answerEthRpc } from './eth-rpc.js'
import type { EthRpcRequest, EthSource } from './eth-rpc.js'
import { countedLogRead, logReadChainOf } from './log-read-counts.js'
import type { NoteLogRead } from './log-read-counts.js'
import type { HeliosNetwork } from './checkpoints.js'

/** The functions of `GNOSIS_NET_0_1`: the ones of `ETH_NET_0_1` it declares, nothing else is asked. */
export const GNOSIS_FUNCTIONS: ReadonlySet<string> = new Set(['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'call', 'getLogs', 'getTransactionReceipt', 'sendRawTransaction'])

export interface ChainDeps {
  readonly host: Pick<OrivonIntegrationHost, 'refusal' | 'limit' | 'unavailable'>
  readonly source: EthSource
  /** A test network, or Gnosis Chain; absent is Ethereum's own. */
  readonly network?: Exclude<HeliosNetwork, 'mainnet'>
  readonly now?: () => number
  /** Told how each read of logs ended, for the bug report (`log-read-counts.ts`); Ethereum's and Gnosis Chain's reads only. */
  readonly noteLogRead?: NoteLogRead
}

/** A signed transaction starts with its type (1 to 127) or, for a legacy one, with the list that holds its fields (192 to 255). */
const isTransactionEnvelope = (bytes: unknown): boolean => bytes instanceof Uint8Array && bytes.length > 0 && ((bytes[0] as number) >= 0xc0 || ((bytes[0] as number) >= 0x01 && (bytes[0] as number) <= 0x7f))

/** An error the browser's own `fail` made: what a reply that does not have the module's shape throws. */
const isInvalid = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'invalid'

/**
 * `source` with the call's own words: what the light client says while a request waits (that it is still syncing) goes to `progress`, which the browser shows under this
 * node's name. The memory of the source (`servers`) is the same object, so what the first call learned of a range is what the next knows.
 */
function reporting (source: EthSource, progress: IntegrationCallContext['progress']): EthSource {
  return { ...source, provider: { request: async (args) => await source.provider.request({ ...args, report: args.report ?? progress }) } }
}

export function createChainImplementation (deps: ChainDeps): IntegrationImplementation {
  const { host, source } = deps
  const now = deps.now ?? Date.now
  const gnosis = deps.network === 'gnosis'

  /**
   * The failure as the page tells it. A `limit` carries its own code: a node's install tests it with a log range that is too wide, and a call the browser routes
   * reaches its asker as `unavailable` from any node, so the words say what to ask instead. What was not answered, with words to tell, is the page's `unavailable`.
   */
  const refused = ({ code, words }: EthFailure): Error => {
    if (code === 'invalid') return host.refusal(words ?? 'the request was refused', words)
    if (code === 'limit') return host.limit(words ?? 'the request asks for more than the light client answers at once', words)
    if (words !== undefined) return host.unavailable(words)
    return new Error(code === 'timeout' ? 'the call took too long' : 'no provider can answer this call now')
  }

  const answer = async (fn: string, args: readonly unknown[], context: IntegrationCallContext): Promise<unknown> => {
    const read = gnosis && !GNOSIS_FUNCTIONS.has(fn) ? undefined : NET_FUNCTIONS[fn]
    if (read === undefined) throw new Error('no provider can answer this call now')
    // A transaction no network takes is refused here, before a client is started: the install's tests of the code run with no network.
    if (fn === 'sendRawTransaction' && !isTransactionEnvelope(args[0])) throw host.refusal('these bytes are not a signed transaction')
    let asked: ReturnType<typeof read.request>
    try {
      asked = read.request(args)
    } catch (error) {
      throw isInvalid(error) ? host.refusal('the request was refused') : error
    }
    const request: EthRpcRequest = {
      kind: 'eth-rpc',
      method: asked.method,
      params: asked.params,
      ...(deps.network === undefined ? {} : { network: deps.network }),
      // Gnosis Chain follows no offchain lookup: a call is told not to, and its revert data is the answer.
      ...(asked.ccipRead === false || (gnosis && fn === 'call') ? { ccipRead: false } : {}),
      ...(Number.isFinite(context.deadlineAt) ? { deadlineMs: Math.max(0, context.deadlineAt - now()) } : {}),
      // Older history is answered by the servers only for a caller that asked `'with'`: one that did not, or that asked `'only'`, is answered by what the client proves.
      ...(context.proof === 'with' && UNPROVEN_HISTORY.has(fn) ? { unprovenHistory: true as const } : {})
    }
    const reply = await countedLogRead(deps.noteLogRead, logReadChainOf(deps.network), fn, async () => await answerEthRpc(request, reporting(source, context.progress), context.signal))
    // What the client checked of this very answer: said beside it, and only for an answer the client gave (the servers' word for old history is marked unproven).
    if (reply.ok && reply.answeredBy.proven) context.prove(reply.answeredBy.block)
    let outcome: ReturnType<typeof outcomeOf>
    try {
      outcome = outcomeOf(fn, reply, gnosis ? 'gnosis' : 'ethereum')
    } catch (error) {
      throw isInvalid(error) ? host.refusal('the answer does not have the declared shape') : error
    }
    if (outcome.ok) return outcome.value
    throw refused(outcome.failure)
  }

  return Object.fromEntries(Object.keys(NET_FUNCTIONS).filter((fn) => !gnosis || GNOSIS_FUNCTIONS.has(fn)).map((fn): [string, IntegrationFunction] => [fn, async (context, ...args) => await answer(fn, args, context)]))
}
