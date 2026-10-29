// BTC_NET_0_1 answered by the Esplora servers Orivon asks for the person: mempool.space first, blockstream.info when the first
// cannot answer a read. The servers learn the addresses and transactions asked about. A read made for a site on a tunnel of its own
// is answered only while the nodes may serve that tunnel's sites, as the verifier does for the nodes it reaches; an app the
// person routed through a tunnel is not answered, since this node would leave by its own route and not the app's.

import { fail } from '../../broker/errors.js'
import { EsploraError, createEsploraClient } from '../../protocols/esplora/client.js'
import type { EsploraCall, EsploraClient } from '../../protocols/esplora/client.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import type { TunnelKind } from '../route/route-state.js'
import { failedWith, msLeft, originOf, servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, ProviderContext } from '../standards/standard-router.js'

export const ESPLORA_PROVIDER_ID = 'builtin-esplora'
/** The name its route sign-in is made under: `local-node:esplora`. */
export const ESPLORA_NODE_NAME = 'esplora'

export interface EsploraNodeDeps extends BuiltinEnvironment {
  /** The node's own fetch (`createNodeFetch`): the only way it reaches the network. */
  readonly fetch: WebFetch
  /** The servers it asks, in order. */
  readonly endpoints: readonly string[]
  /** The tunnel the website at `origin` has of its own, if it has one. */
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /** Whether the nodes may serve a website on `tunnel` (`nodesMayServeTunnelSites`). */
  readonly mayServeTunnelSite: (tunnel: TunnelKind) => boolean
}

type Args = readonly unknown[]

const refused = (failure: EsploraError['failure']): never => {
  if (failure === 'invalid') throw fail('invalid', 'the request was refused')
  return failedWith(failure)
}

export function createEsploraProvider (deps: EsploraNodeDeps): CodeProvider {
  const client: EsploraClient = createEsploraClient({ fetch: allowlisted(deps.endpoints, deps.fetch, 'the Bitcoin node'), endpoints: deps.endpoints, now: deps.now })

  /** A call serving a website on a tunnel of its own, or an app routed through one, may not be answered from here when the nodes are not on that tunnel. */
  function mayServe (caller: ReturnType<typeof servedBy>['caller']): void {
    const origin = originOf(caller)
    if (origin === undefined) return
    if (deps.routedApp(origin)) throw fail('unavailable', 'no provider can answer this call now')
    const tunnel = deps.siteTunnel(origin)
    if (tunnel !== undefined && !deps.mayServeTunnelSite(tunnel)) throw fail('unavailable', 'no provider can answer this call now')
  }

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
      const { caller } = servedBy(deps, context)
      mayServe(caller)
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(msLeft(deps, context))])
      try {
        return await answer(fn, args, { signal, deadlineAt: context.deadlineAt })
      } catch (error) {
        if (context.signal.aborted) throw error
        if (error instanceof EsploraError) return refused(error.failure)
        if (error instanceof Error && 'code' in error && typeof error.code === 'string') throw error
        return refused('unavailable')
      }
    }
  }
}
