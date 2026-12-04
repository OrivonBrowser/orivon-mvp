// BOLTZ_NET_0_1 answered by Boltz's public API, for the browser's own payments: a facilitator that pays a Lightning invoice from
// Bitcoin reaches Boltz through this node and has no socket of its own. Boltz learns the fees every quote reads, and, once the person
// has paid, the invoice (so who is paid and how much), the key a refund will be signed with and the address the coins are locked at.
// A call made for a website on a tunnel of its own is answered only while the nodes may serve that tunnel's sites; an app the person
// routed through a tunnel is not answered, since this node would leave by its own route and not the app's.

import { fail } from '../../broker/errors.js'
import { BoltzError, createBoltzClient } from '../../payments/clients/boltz.js'
import type { BoltzCall, BoltzClient, SubmarineRequest } from '../../payments/clients/boltz.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { failedWith, msLeft, servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, ProviderContext } from '../standards/standard-router.js'
import { checkServed } from './serve-check.js'
import type { ServeCheckDeps } from './serve-check.js'

export const BOLTZ_PROVIDER_ID = 'builtin-boltz'
/** The name its route sign-in is made under: `local-node:boltz`. */
export const BOLTZ_NODE_NAME = 'boltz'

export interface BoltzNodeDeps extends BuiltinEnvironment, ServeCheckDeps {
  /** The node's own fetch (`createNodeFetch`): the only way it reaches the network. */
  readonly fetch: WebFetch
  /** The Boltz origin it asks. */
  readonly endpoint: string
  /** Told whether each call was answered or could not be, for the row's health. */
  readonly report?: { readonly answered: () => void, readonly failed: () => void }
}

type Args = readonly unknown[]

const refused = (failure: BoltzError['failure']): never => {
  if (failure === 'invalid') throw fail('invalid', 'the request was refused')
  return failedWith(failure)
}

/**
 * The failure of a call that creates a swap. The router tries the next provider when this one is `unavailable`, and a swap Boltz
 * made whose answer was lost would be made twice, so only a refusal (Boltz's own 4xx, or a request refused here before it was sent)
 * is final and everything else, which may have reached Boltz, is a `timeout`: the payment follows what it was told.
 */
const createdFailure = (error: unknown): never => {
  if (error instanceof BoltzError && error.failure === 'invalid') return refused('invalid')
  throw fail('timeout', 'the call took too long')
}

function requestOf (value: unknown): SubmarineRequest {
  const asked = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const { invoice, refundPublicKey, pairHash } = asked
  if (typeof invoice !== 'string' || typeof refundPublicKey !== 'string' || typeof pairHash !== 'string') throw new BoltzError('invalid', 'not a swap request')
  return { invoice, refundPublicKey, pairHash }
}

export function createBoltzProvider (deps: BoltzNodeDeps): CodeProvider {
  const client: BoltzClient = createBoltzClient({ fetch: allowlisted([deps.endpoint], deps.fetch, 'the Boltz node'), endpoint: deps.endpoint, now: deps.now })

  async function answer (fn: string, args: Args, call: BoltzCall): Promise<unknown> {
    switch (fn) {
      case 'pairs': return await client.pairs(call)
      case 'createSubmarine': return await client.createSubmarine(requestOf(args[0]), call)
      case 'swapStatus': return await client.swapStatus(args[0] as string, call)
      default: throw fail('unavailable', 'no provider can answer this call now')
    }
  }

  return {
    id: BOLTZ_PROVIDER_ID,
    name: 'Boltz (api.boltz.exchange)',
    where: 'api.boltz.exchange',
    codes: ['BOLTZ_NET_0_1'],
    servesTunnel: true,
    async call (_code, fn, args, context: ProviderContext) {
      checkServed(deps, servedBy(deps, context))
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(msLeft(deps, context))])
      try {
        const value = await answer(fn, args, { signal, deadlineAt: context.deadlineAt })
        deps.report?.answered()
        return value
      } catch (error) {
        if (context.signal.aborted) throw error
        const coded = error instanceof Error && 'code' in error && typeof error.code === 'string'
        if (error instanceof BoltzError ? error.failure === 'unavailable' : !coded) deps.report?.failed()
        if (fn === 'createSubmarine' && !coded) return createdFailure(error)
        if (error instanceof BoltzError) return refused(error.failure)
        if (coded) throw error
        return refused('unavailable')
      }
    }
  }
}
