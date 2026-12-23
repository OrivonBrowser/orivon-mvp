// The place of a site's Ethereum transaction as `code-providers.ts`, the providers of a coin core reads itself, asks for it: the line is read from the node, and the number goes into
// the transaction's own `nonce`. It is `places.ts` over that line.
import { fail } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { EthNetCall } from '../../wallet/eth/eth-code.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { takePlace, Unplaceable } from './places.js'
import type { PlacingDeps, TakenPlace } from './places.js'
import { lineOf } from './site-nonces.js'
import type { Session } from './wallet-session.js'

export { addressAwaitsAnswer, addressInTheWay, GOES_AFTER, patienceOf, placingOf, REPLACES, WAIT_FOR_ADDRESS_MS } from './places.js'
export type { PlacingDeps as SiteTransactionDeps } from './places.js'

export interface PlacedTransaction extends Omit<TakenPlace, 'place'> {
  /** The arguments of the call, with the nonce the transaction signs at. */
  readonly args: readonly unknown[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** Takes the place of the transaction `args` asks to sign. Nothing is taken for a call whose arguments the Crypto is to refuse, or for a payment's own. */
export async function placeTransaction (
  deps: PlacingDeps,
  job: { readonly session: Session, readonly context: ProviderContext, readonly net: EthNetCall, readonly args: readonly unknown[], readonly sendsLater?: true }
): Promise<PlacedTransaction | undefined> {
  const { session, context, net } = job
  if (session.parties.caller === PAYMENTS_PRINCIPAL && session.parties.internal === true) return undefined
  const [transaction] = job.args
  if (job.args.length !== 1 || !isRecord(transaction)) return undefined
  const named = transaction['nonce']
  if (named !== undefined && !(typeof named === 'number' && Number.isSafeInteger(named) && named >= 0)) return undefined
  const whole = async (fn: string, args: readonly unknown[], least: number): Promise<number> => {
    const value = await net(fn, args)
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= least) return value
    throw fail('unavailable', 'no provider can answer this call now')
  }
  try {
    const taken = await takePlace(deps, {
      session,
      context,
      ...(job.sendsLater === true ? { sendsLater: true as const } : {}),
      line: async () => {
        const chainId = await whole('chainId', [], 1)
        return {
          key: lineOf(String(chainId), session.text),
          ...(named === undefined ? {} : { given: named as number }),
          next: async () => await whole('getTransactionCount', [session.text, 'latest'], 0)
        }
      }
    })
    if (taken === undefined) return undefined
    const { place, ...rest } = taken
    return { ...rest, args: named === undefined ? [{ ...transaction, nonce: place }] : job.args }
  } catch (error) {
    throw error instanceof Unplaceable ? error.reason : error
  }
}
