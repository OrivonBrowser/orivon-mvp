// The three calls of the `plan` group of ETH_0_1, answered over the records of series (`series-store.ts`): `sendPlan` signs a plan of storage transactions after one confirmation
// and starts sending it, `planStatus` and `planCancel` answer by id, to the caller and the site it works for and to no one else. Any caller that was given the group may ask:
// what fences it is what the plan signs (`sign-storage.ts`), not who asks. An integration that asks for a site pays from that site's address, and is answered only the id and the
// state of each step: the signed bytes stay in the record until the plan ends. The person confirmed every transaction of a plan, so a page or an integration that goes away does not
// stop it; the grant of the `plan` group is held as a series' grant is (`series-grant.ts`), so a grant the person removes, or an integration they remove, stops the steps not yet sent,
// and the wallet's own list of what is being sent has the person's Stop.
import { fail } from '../../broker/errors.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { rootOf } from './asking-place.js'
import { adaptCoreCrypto } from './builtin-adapter.js'
import { builtinCryptoBy } from './builtins.js'
import type { WalletProvidersDeps } from './code-providers.js'
import { ownerOf } from './series-call.js'
import { MAX_KEPT_PER_OWNER, seriesWireOver } from './series-store.js'
import type { SeriesProgress } from './series-store.js'
import { memoized } from './sign-plan.js'
import { signStoragePlan } from './sign-storage.js'
import { addressInTheWay, placeTransaction, placingOf } from './site-transaction.js'
import { openSession } from './wallet-session.js'

const CODE = 'ETH_0_1'
const GROUP = 'plan'

/** The functions of the `plan` group of ETH_0_1. */
export const PLAN_FUNCTIONS: ReadonlySet<string> = new Set(['sendPlan', 'planStatus', 'planCancel'])

async function startPlan (deps: WalletProvidersDeps, context: ProviderContext, parties: ServedParties, args: readonly unknown[]): Promise<SeriesProgress> {
  const asked = args[0] as { readonly chainId?: unknown, readonly steps?: unknown } | undefined
  if (!Array.isArray(asked?.steps) || asked.steps.length === 0) throw fail('invalid', 'a plan needs a transaction')
  // The steps share one set of reads, so the caller is counted for a few, and so the steps share the chain, the fees and the count the nonces start from.
  const net = memoized(deps.reads.eth(context, parties))
  if (await net('chainId', []) !== asked.chainId) throw fail('invalid', 'the plan is for another network than the browser uses')
  const { series: store } = deps
  if (store === undefined) throw fail('unavailable', 'no provider can answer this call now')
  const owner = ownerOf(parties)
  // The records of a caller are counted before anything is asked of the person or the Account: one that fills them gets no sheet.
  if (store.kept(owner) >= MAX_KEPT_PER_OWNER) throw fail('limit', `${String(MAX_KEPT_PER_OWNER)} plans and series are kept for this caller already`)
  const built = adaptCoreCrypto(createEthCrypto({ net }), { decode: deps.flow.decode, by: builtinCryptoBy(CODE), style: 'parts' })
  const crypto = deps.cryptos?.cryptoFor(CODE, built, context) ?? built
  const session = await openSession(deps, crypto, CODE, context, 'key', { forSite: true })
  // One series or plan at a time sends from an address: its nonces follow one another from the next one, and a second would sign the ones the first still holds.
  if (store.holds(session.text)) throw addressInTheWay()
  const place = async (member: readonly unknown[]) => await placeTransaction(placingOf(deps), { session, context, net, args: member, sendsLater: true })
  const signed = await signStoragePlan(deps.flow, { session, context, crypto, ask: asked, place })
  const wire = deps.reads.series(parties)
  // The grant is read here and not before, once every signature is made: one that cannot be read is not held, so the plan stops at its first step rather than send for a caller that may have lost it.
  const watch = deps.seriesGrants?.(parties.caller, rootOf(parties), GROUP) ?? null
  try {
    return store.start(owner, {
      chainId: signed.chainId,
      site: rootOf(parties),
      signer: signed.signer,
      nonces: signed.nonces,
      bytes: signed.bytes,
      wire: seriesWireOver(wire),
      granted: async () => watch?.stands() === true,
      release: () => { watch?.release() },
      // A data contract another transaction created meanwhile reverts the step that creates it, and the content is there all the same: the step counts as mined.
      afterReceipt: async (at, _receipt, signal) => {
        const pointer = signed.pointers[at]
        if (pointer === null || pointer === undefined) return false
        const code = await wire.read('getCode', [pointer, 'latest'], signal)
        return code instanceof Uint8Array && code.length > 0
      }
    })
  } catch (error) {
    watch?.release()
    for (const each of signed.placed) each.unsigned()
    throw error
  }
}

/** A plan is a caller's to ask, for itself or for the site it works for: the browser's own code (the payments, the names caller) never asks one. */
export async function planCall (deps: WalletProvidersDeps, context: ProviderContext, parties: ServedParties, fn: string, args: readonly unknown[]): Promise<SeriesProgress | boolean | null> {
  if (parties.internal === true) throw fail('denied', 'this call is not allowed')
  const id = args[0]
  if (fn === 'planStatus') return typeof id === 'string' ? deps.series?.status(ownerOf(parties), id) ?? null : null
  if (fn === 'planCancel') return typeof id === 'string' && deps.series?.cancel(ownerOf(parties), id) === true
  return await startPlan(deps, context, parties, args)
}
