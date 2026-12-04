// The functions of BOLTZ_NET_0_1, over Boltz's public API: the fees and limits of the Bitcoin-to-Lightning pair, the making of a submarine swap and a swap's status. Boltz learns the fees every quote
// reads and, once the person has paid, the invoice (so who is paid and how much), the key a refund will be signed with and the address the coins are locked at. The page asks with its own `fetch`, which the
// browser holds to the server of the declaration and sends out by the route of the page's origin, so nothing here chooses a route or checks whom a call serves: the browser does both for every network node.
// A request that is not well formed, and one Boltz refuses with a status of its own, is a refusal (the asker reads `invalid`, and no other provider is asked); every other failure is thrown, which the browser
// reads as the node being unable to answer, and for the making of a swap, which may have reached Boltz before the answer was lost, as a `timeout`: the payment follows what it was told and a swap is never made twice.
import type { IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { BOLTZ_ENDPOINT, BoltzError, createBoltzClient } from '../../../payments/clients/boltz.js'
import type { BoltzCall, BoltzClient, BoltzFetch, SubmarineRequest } from '../../../payments/clients/boltz.js'

export interface BoltzRowOptions {
  /** How a request leaves, the page's own `fetch` when none is given; the row makes every request one that follows no redirect. */
  readonly fetch?: BoltzFetch
  /** The origin it asks. */
  readonly endpoint?: string
  readonly now?: () => number
}

/** A request that follows no redirect, whatever sends it: the server that moved is no Boltz to take a swap from. */
const unredirected = (send: BoltzFetch): BoltzFetch => async (url, init) => await send(url, { ...init, redirect: 'manual' })

/** What the page is given of the call: when it is over and the signal that fires then. A call that names no deadline has none to give a server. */
const callOf = (context: { readonly signal: AbortSignal, readonly deadlineAt: number }): BoltzCall =>
  Number.isFinite(context.deadlineAt) ? { signal: context.signal, deadlineAt: context.deadlineAt } : { signal: context.signal }

function requestOf (value: unknown): SubmarineRequest {
  const asked = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const { invoice, refundPublicKey, pairHash } = asked
  if (typeof invoice !== 'string' || typeof refundPublicKey !== 'string' || typeof pairHash !== 'string') throw new BoltzError('invalid', 'not a swap request')
  return { invoice, refundPublicKey, pairHash }
}

export function createBoltzRow (host: Pick<OrivonIntegrationHost, 'refusal'>, options: BoltzRowOptions = {}): IntegrationImplementation {
  const client: BoltzClient = createBoltzClient({
    fetch: unredirected(options.fetch ?? (async (url, init) => await globalThis.fetch(url, init))),
    endpoint: options.endpoint ?? BOLTZ_ENDPOINT,
    ...(options.now === undefined ? {} : { now: options.now })
  })

  /** A refusal ends the walk; any other failure is the node being unable to answer. */
  const asked = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      if (error instanceof BoltzError && error.failure === 'invalid') throw host.refusal('the request was refused')
      throw error instanceof Error ? error : new Error(String(error))
    }
  }

  return {
    pairs: async (context) => await asked(async () => await client.pairs(callOf(context))),
    createSubmarine: async (context, request) => await asked(async () => await client.createSubmarine(requestOf(request), callOf(context))),
    swapStatus: async (context, id) => await asked(async () => await client.swapStatus(id as string, callOf(context)))
  }
}
