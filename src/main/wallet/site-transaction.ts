// Where a site's own Ethereum transaction stands among the transactions of its address. The nonce is taken through the payments' ledger (`site-nonces.ts`) and put
// into the transaction the Crypto is asked to prepare, so the Crypto and the Account see a number and nothing of the ledger; a payment's own signature
// names its nonce, holds the ledger's turn itself, and never comes here.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { ProviderContext } from '../standards/standard-router.js'
import type { SiteNonces } from './site-nonces.js'
import type { Session } from './wallet-session.js'

/** What the sheet says of a transaction that goes behind another of its address. */
export const GOES_AFTER: ConfirmRow = { label: 'Order', value: 'Goes after an earlier transaction from this address that is not in a block yet' }

export interface SiteTransactionDeps {
  readonly nonces: SiteNonces
  readonly log: (message: string) => void
  readonly now: () => number
}

export interface PlacedTransaction {
  /** The arguments of the call, with the nonce the transaction signs at. */
  readonly args: readonly unknown[]
  /** Rows the sheet shows besides what the Crypto read from the bytes. */
  readonly rows: readonly ConfirmRow[]
  /** The signature was made: the nonce stays taken. */
  readonly signed: () => void
  /** The call ended with no signature: the nonce goes back. */
  readonly unsigned: () => void
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/**
 * Takes the place of the transaction `args` asks to sign, after every payment of the address in flight. Nothing is taken for a call whose arguments the Crypto
 * is to refuse, or for a payment's own. The wait for a payment is logged without the address or the amount.
 */
export async function placeTransaction (
  deps: SiteTransactionDeps,
  job: { readonly session: Session, readonly context: ProviderContext, readonly net: EthNetCall, readonly args: readonly unknown[] }
): Promise<PlacedTransaction | undefined> {
  const { session, context, net } = job
  if (session.parties.caller === PAYMENTS_PRINCIPAL && session.parties.internal === true) return undefined
  const [transaction] = job.args
  if (job.args.length !== 1 || !isRecord(transaction)) return undefined
  const named = transaction['nonce']
  if (named !== undefined && !(typeof named === 'number' && Number.isSafeInteger(named) && named >= 0)) return undefined

  const unavailable = (): never => { throw fail('unavailable', 'no provider can answer this call now') }
  try {
    const chain = await net('chainId', [])
    const chainId = typeof chain === 'number' && Number.isSafeInteger(chain) && chain > 0 ? chain : unavailable()
    let waited = false
    const claim = await deps.nonces.claim({
      chainId,
      address: session.text,
      ...(named === undefined ? {} : { given: named }),
      latest: async () => {
        const count = await net('getTransactionCount', [session.text, 'latest'])
        return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : unavailable()
      },
      holdMs: Math.max(0, context.deadlineAt - deps.now()),
      signal: context.signal,
      waiting: (on) => {
        if (!on || waited) return
        waited = true
        deps.log('[wallet] a transaction waits for a payment from its address to go through')
      }
    })
    return {
      args: named === undefined ? [{ ...transaction, nonce: claim.nonce }] : job.args,
      rows: claim.behind ? [GOES_AFTER] : [],
      signed: claim.signed,
      unsigned: claim.unsigned
    }
  } catch (error) {
    if (context.signal.aborted) throw fail('closed', 'the call is no longer wanted')
    deps.log('[wallet] a transaction was not signed: a payment still holds its address, or the node did not answer')
    if (isOrivonErrorLike(error)) throw error
    return unavailable()
  }
}
