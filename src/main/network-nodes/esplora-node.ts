// BTC_NET_0_1 answered by the Esplora servers Orivon asks for the person: mempool.space first, blockstream.info when the first
// cannot answer a read. The servers learn the addresses and transactions asked about. A read made for a site on a tunnel of its own
// is answered only while the nodes may serve that tunnel's sites, as the verifier does for the nodes it reaches; an app the
// person routed through a tunnel is not answered, since this node would leave by its own route and not the app's.

import { fail } from '../../broker/errors.js'
import { EsploraError, createEsploraClient } from '../../protocols/esplora/client.js'
import type { EsploraCall, EsploraClient } from '../../protocols/esplora/client.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { failedWith, msLeft, servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, ProviderContext } from '../standards/standard-router.js'
import { checkServed } from './serve-check.js'
import type { ServeCheckDeps } from './serve-check.js'

export const ESPLORA_PROVIDER_ID = 'builtin-esplora'
/** The name its route sign-in is made under: `local-node:esplora`. */
export const ESPLORA_NODE_NAME = 'esplora'

export interface EsploraNodeDeps extends BuiltinEnvironment, ServeCheckDeps {
  /** The node's own fetch (`createNodeFetch`): the only way it reaches the network. */
  readonly fetch: WebFetch
  /** The servers it asks, in order. */
  readonly endpoints: readonly string[]
  /** Told whether each call was answered or could not be, for the row's health. */
  readonly report?: { readonly answered: () => void, readonly failed: () => void }
}

type Args = readonly unknown[]

const refused = (failure: EsploraError['failure']): never => {
  if (failure === 'invalid') throw fail('invalid', 'the request was refused')
  return failedWith(failure)
}

/**
 * A broadcast's failure. The router tries the next provider when this one is `unavailable`, which would send the transaction
 * twice, so only a refusal (the explorer's 400) is final and everything else, which may have reached the network, is a `timeout`:
 * the page reads the transaction by its id.
 */
const sentFailure = (error: unknown): never => {
  if (error instanceof EsploraError && error.failure === 'invalid') return refused('invalid')
  throw fail('timeout', 'the call took too long')
}

export function createEsploraProvider (deps: EsploraNodeDeps): CodeProvider {
  const client: EsploraClient = createEsploraClient({ fetch: allowlisted(deps.endpoints, deps.fetch, 'the Bitcoin node'), endpoints: deps.endpoints, now: deps.now })

  async function answer (fn: string, args: Args, call: EsploraCall): Promise<unknown> {
    switch (fn) {
      case 'getUTXOs': return await client.utxos(args[0] as string, call)
      case 'getBlockHeight': return await client.tip(call)
      case 'estimateFees': return await client.feeEstimates(call)
      case 'getAddressHistory': return await client.addressTxs(args[0] as string, call)
      case 'addressActivity': return (await client.addressTxs(args[0] as string, { ...call, sinceHeight: args[1] as number })).map(({ txid, height }) => ({ txid, height }))
      case 'getTransaction': {
        const raw = await client.txHex(args[0] as string, call)
        if (raw === null) return null
        const [status, tip] = await Promise.all([client.tx(args[0] as string, call), client.tip(call)])
        if (status === null) throw new EsploraError('unavailable', 'the server knows the transaction but not its status')
        return { raw, height: status.height, confirmations: status.height === null ? 0 : Math.max(1, tip - status.height + 1) }
      }
      case 'getOutspend': {
        const found = await client.outspend(args[0] as string, args[1] as number, call)
        if (found === null) return null
        if (!found.spent) return { spent: false, txid: null, height: null, confirmations: 0 }
        const tip = found.height === null ? 0 : await client.tip(call)
        return { spent: true, txid: found.txid, height: found.height, confirmations: found.height === null ? 0 : Math.max(1, tip - found.height + 1) }
      }
      case 'broadcastTransaction': {
        const transaction = args[0]
        if (!(transaction instanceof Uint8Array) || transaction.byteLength === 0) throw new EsploraError('invalid', 'not a transaction')
        return await client.broadcast(transaction, call)
      }
      default: throw fail('unavailable', 'no provider can answer this call now')
    }
  }

  return {
    id: ESPLORA_PROVIDER_ID,
    name: 'mempool.space (Bitcoin)',
    where: 'mempool.space, then blockstream.info',
    codes: ['BTC_NET_0_1'],
    async call (_code, fn, args, context: ProviderContext) {
      // A call an integration makes for a site or an app is answered by the route that site or app chose too.
      checkServed(deps, servedBy(deps, context))
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(msLeft(deps, context))])
      try {
        const value = await answer(fn, args, { signal, deadlineAt: context.deadlineAt })
        deps.report?.answered()
        return value
      } catch (error) {
        if (context.signal.aborted) throw error
        const coded = error instanceof Error && 'code' in error && typeof error.code === 'string'
        if (error instanceof EsploraError ? error.failure === 'unavailable' : !coded) deps.report?.failed()
        if (fn === 'broadcastTransaction' && !coded) return sentFailure(error)
        if (error instanceof EsploraError) return refused(error.failure)
        if (coded) throw error
        return refused('unavailable')
      }
    }
  }
}
