// The functions of BTC_NET_0_1, over the Esplora servers the declaration names: mempool.space first, blockstream.info when the first cannot answer a read. The
// servers learn the addresses and transactions asked about. The page asks them with its own `fetch`, which the browser holds to the servers of the declaration
// and sends out by the route of the page's origin, so nothing here chooses a route or checks whom a call serves: the browser does both for every network node.
// A refusal of the explorer is a refusal (the asker reads `invalid`); every other failure is thrown, which the browser reads as the node being unable to answer,
// or, for the broadcast, as a call that may have been sent.
import type { IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { EsploraError, createEsploraClient } from './esplora/client.js'
import type { EsploraCall, EsploraClient, EsploraFetch } from './esplora/client.js'
import { ESPLORA_ENDPOINTS } from './esplora/endpoints.js'
import { isSerializedTransaction } from './transaction.js'

export interface BitcoinRowOptions {
  /** How a request leaves: the page's own `fetch`, which follows no redirect. */
  readonly fetch?: EsploraFetch
  /** The servers it asks, in order. */
  readonly endpoints?: readonly string[]
  readonly now?: () => number
}

/** A request that follows no redirect: the explorer that moved is no explorer to take the answer from. */
const direct: EsploraFetch = async (url, init) => await globalThis.fetch(url, { ...init, redirect: 'manual' })

/** What the page is given of the call: when it is over and the signal that fires then. A call that names no deadline has none to give a server. */
const callOf = (context: { readonly signal: AbortSignal, readonly deadlineAt: number }): EsploraCall =>
  Number.isFinite(context.deadlineAt) ? { signal: context.signal, deadlineAt: context.deadlineAt } : { signal: context.signal }

export function createBitcoinRow (host: Pick<OrivonIntegrationHost, 'refusal'>, options: BitcoinRowOptions = {}): IntegrationImplementation {
  const client: EsploraClient = createEsploraClient({ fetch: options.fetch ?? direct, endpoints: options.endpoints ?? ESPLORA_ENDPOINTS, ...(options.now === undefined ? {} : { now: options.now }) })

  /** A refusal ends the walk; any other failure is the node being unable to answer, which an explorer's overload or a connection that failed is. */
  const failed = (error: unknown): Error => {
    if (error instanceof EsploraError && error.failure === 'invalid') return host.refusal('the explorer refused the request')
    return error instanceof Error ? error : new Error(String(error))
  }
  const asked = async <T>(read: Promise<T>): Promise<T> => await read.catch((error: unknown) => { throw failed(error) })

  return {
    getUTXOs: async (context, address) => await asked(client.utxos(address as string, callOf(context))),
    getBlockHeight: async (context) => await asked(client.tip(callOf(context))),
    estimateFees: async (context) => await asked(client.feeEstimates(callOf(context))),
    getAddressHistory: async (context, address) => await asked(client.addressTxs(address as string, callOf(context))),
    addressActivity: async (context, address, sinceHeight) =>
      (await asked(client.addressTxs(address as string, { ...callOf(context), sinceHeight: sinceHeight as number }))).map(({ txid, height }) => ({ txid, height })),
    getTransaction: async (context, txid) => await asked((async () => {
      const call = callOf(context)
      const raw = await client.txHex(txid as string, call)
      if (raw === null) return null
      const [status, tip] = await Promise.all([client.tx(txid as string, call), client.tip(call)])
      if (status === null) throw new EsploraError('unavailable', 'the server knows the transaction but not its status')
      return { raw, height: status.height, confirmations: status.height === null ? 0 : Math.max(1, tip - status.height + 1) }
    })()),
    getOutspend: async (context, txid, vout) => await asked((async () => {
      const call = callOf(context)
      const found = await client.outspend(txid as string, vout as number, call)
      if (found === null) return null
      if (!found.spent) return { spent: false, txid: null, height: null, confirmations: 0 }
      const tip = found.height === null ? 0 : await client.tip(call)
      return { spent: true, txid: found.txid, height: found.height, confirmations: found.height === null ? 0 : Math.max(1, tip - found.height + 1) }
    })()),
    broadcastTransaction: async (context, transaction) => await asked((async () => {
      if (!(transaction instanceof Uint8Array) || !isSerializedTransaction(transaction)) throw new EsploraError('invalid', 'not a transaction')
      return await client.broadcast(transaction, callOf(context))
    })())
  }
}
