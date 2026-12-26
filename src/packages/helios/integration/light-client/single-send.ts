// A signed transaction goes to one execution server, and to a second only when the first refused it for a reason that is its own policy (a fee its pool will not take, a quota) or that nothing names. `failoverRpc` would
// send a request that fails to the next server, which for a broadcast is a second send of money the person did not ask for twice; here an answer of any kind but such a refusal ends the attempt.
// DESIGN.md says what each outcome means to the caller.

import { keccak256 } from 'viem'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { problemOf } from './rpc-failover.js'
import { maskText } from '../../../../protocols/servers/endpoint-mask.js'
import { classifySendRefusal, isServerPolicy, sendRefusalWords } from './send-refusal.js'
import type { SendRefusalReason } from './send-refusal.js'

export const SEND_METHOD = 'eth_sendRawTransaction'

/** A server that answered this recently is one the transaction is sent to, ahead of one that did not. */
const HEALTHY_WITHIN_MS = 60_000
/** Shorter than the 30 s the broadcast function is given, so the caller hears this and not its own deadline. */
const SEND_DEADLINE_MS = 25_000

const HASH = /^0x[0-9a-f]{64}$/i
const ALREADY_KNOWN = /already known|alreadyknown|known transaction|already imported|already_exists/i
const NONCE_TOO_LOW = /nonce too low|nonce is too low|oldnonce|nonce has already been used/i

/**
 * Why a send did not end in a hash. `rejected`: a server answered and will not take the transaction, so sending it again
 * changes nothing; `reason` is the one word of `send-refusal.ts` for why, and the message names it. `undetermined`: it left this
 * computer and no usable answer came back, so the network may hold it.
 */
export class SendFailure extends Error {
  override readonly name = 'SendFailure'
  constructor (readonly outcome: 'rejected' | 'undetermined', message: string, readonly reason?: SendRefusalReason) {
    super(message)
  }
}

/** A refusal of a server, with the word for it in the message, which is all that is kept of what the server said unless no word of the list names it: then its words, cleaned of every number that could be an address or an amount. */
function refusal (reason: SendRefusalReason, code: number | undefined, said?: string): SendFailure {
  return new SendFailure('rejected', sendRefusalWords(reason, code, said), reason)
}

export interface SingleSend {
  /** Hears each outcome of an execution server, as `failoverRpc`'s `note` does: `undefined` when it answered, else why not. */
  readonly heard: (endpoint: string, problem: string | undefined) => void
  /** The hash of `rawTransaction`, once a server took it, or already had it, or mined it. Throws a `SendFailure`, or a `ResolutionError` `unavailable` when nothing was sent. */
  readonly send: (rawTransaction: Hex) => Promise<Hex>
}

type Reply = { readonly result: unknown } | { readonly error: { readonly code: number | undefined, readonly message: string } }

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `endpoints` is read at each send, so a server dropped from the light client's list is not sent to. */
export function createSingleSend (endpoints: () => readonly string[], fetch: WebFetch, now: () => number = Date.now): SingleSend {
  const answeredAt = new Map<string, number>()
  let id = 0

  const heard = (endpoint: string, problem: string | undefined): void => {
    if (problem === undefined) answeredAt.set(endpoint, now())
    else answeredAt.delete(endpoint)
  }

  const healthy = (endpoint: string): boolean => now() - (answeredAt.get(endpoint) ?? Number.NEGATIVE_INFINITY) <= HEALTHY_WITHIN_MS

  function chosen (): string | undefined {
    const listed = endpoints()
    return listed.find(healthy) ?? listed[0]
  }

  /** One POST to `endpoint`. A server's text is read here and never repeated as it stands: it may quote the address. */
  async function exchange (endpoint: string, method: string, params: readonly unknown[], signal: AbortSignal): Promise<Reply> {
    let text: string
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal })
      if (!response.ok) {
        heard(endpoint, `answered ${String(response.status)}`)
        // A server that is too busy to read the request has taken nothing, so the transaction can go to another.
        if (response.status === 429) throw refusal('rate-limited', undefined)
        throw new SendFailure('undetermined', `the server answered ${String(response.status)}; the transaction may have reached the network`)
      }
      text = await response.text()
    } catch (error) {
      if (error instanceof SendFailure) throw error
      const problem = problemOf(error)
      heard(endpoint, problem)
      throw new SendFailure('undetermined', `the server ${problem}; the transaction may have reached the network`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = undefined
    }
    if (!isRecord(parsed)) {
      heard(endpoint, 'answered something that is not JSON-RPC')
      throw new SendFailure('undetermined', 'the server answered something that is not JSON-RPC; the transaction may have reached the network')
    }
    heard(endpoint, undefined)
    const error = parsed['error']
    if (error === undefined || error === null) return { result: parsed['result'] }
    const { code, message } = isRecord(error) ? error : {}
    return { error: { code: typeof code === 'number' && Number.isInteger(code) ? code : undefined, message: typeof message === 'string' ? message : '' } }
  }

  /** The server a send goes to after `refusing` refused it, for a reason that is the server's own: the first of the others that answered lately, or the first of them. */
  function another (refusing: string): string | undefined {
    const others = endpoints().filter((endpoint) => endpoint !== refusing)
    return others.find(healthy) ?? others[0]
  }

  /** One server's whole answer to a send: the hash when it took the transaction, had it or mined it, and a `SendFailure` otherwise. */
  async function sendTo (endpoint: string, rawTransaction: Hex, hash: Hex, signal: AbortSignal): Promise<Hex> {
    const sent = await exchange(endpoint, SEND_METHOD, [rawTransaction], signal)
    if ('result' in sent) {
      if (typeof sent.result !== 'string' || !HASH.test(sent.result)) throw new SendFailure('undetermined', 'the server answered something that is not a transaction hash; the transaction may have reached the network')
      return hash
    }
    if (ALREADY_KNOWN.test(sent.error.message)) return hash
    if (NONCE_TOO_LOW.test(sent.error.message)) {
      // The first send may have been mined before this one: the receipt tells that transaction from another that took the nonce.
      const receipt = await exchange(endpoint, 'eth_getTransactionReceipt', [hash], signal)
      if ('result' in receipt && isRecord(receipt.result)) return hash
      if ('result' in receipt) throw refusal('nonce-used', undefined)
      throw new SendFailure('undetermined', 'the server could not say whether the transaction was mined')
    }
    const reason = classifySendRefusal(sent.error.code, sent.error.message)
    // Masked before anything of it is kept: the failure's message reaches the log, and a server may quote its own key.
    throw refusal(reason, sent.error.code, maskText(sent.error.message, [endpoint, ...endpoints()]))
  }

  return {
    heard,
    async send (rawTransaction) {
      const endpoint = chosen()
      if (endpoint === undefined) throw new ResolutionError('unavailable', 'no execution server is configured')
      const hash = keccak256(rawTransaction)
      const signal = AbortSignal.timeout(SEND_DEADLINE_MS)
      try {
        return await sendTo(endpoint, rawTransaction, hash, signal)
      } catch (error) {
        // A server that will not take a transaction at its own price, or any more of them, or refuses it for a reason nothing names, says nothing of what another would do; the same bytes, which are the same hash, go to one other.
        const next = error instanceof SendFailure && error.outcome === 'rejected' && error.reason !== undefined && isServerPolicy(error.reason) ? another(endpoint) : undefined
        if (next === undefined) throw error
        return await sendTo(next, rawTransaction, hash, signal)
      }
    }
  }
}
