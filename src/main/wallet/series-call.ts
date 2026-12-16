// The three calls of the `series` group of ETH_0_1, answered over the records of series (`series-store.ts`): `sendSeries` signs a site's series after one confirmation and starts
// sending it, `seriesStatus` and `seriesCancel` answer by id, to the caller and the site it works for and to no one else. A series is never asked for by the browser's own
// callers. What a site is answered is a record with no signed byte in it; the bytes stay in the record until the series ends.
import { fail } from '../../broker/errors.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { rootOf } from './asking-place.js'
import { activeCrypto } from './active-crypto.js'
import type { WalletProvidersDeps } from './code-providers.js'
import { memoized } from './sign-plan.js'
import { seriesWireOver, MAX_KEPT_PER_OWNER } from './series-store.js'
import type { SeriesProgress, SeriesStore } from './series-store.js'
import { signSeries } from './sign-series.js'
import { addressAwaitsAnswer, addressInTheWay, placeTransaction, placingOf } from './site-transaction.js'
import { openSession } from './wallet-session.js'

const CODE = 'ETH_0_1'

/** Whose a record is: the caller and the site it works for, so a series is read and stopped by the one that asked for it and by no other. */
export const ownerOf = (parties: ServedParties): string => `${parties.caller}\n${rootOf(parties)}`

/**
 * What a plan or a series takes of its address before it asks the person anything: one at a time sends from an address, and one at a time is asked about it. An address a series
 * is sending from answers `limit` in the words of a transaction in the way; one a call has taken and not started or let go answers `limit` in the words of a request awaiting
 * its answer. Nothing is awaited between the check and the take, so two calls started together reach one sheet. The answer is the release: every call that takes it lets it go
 * when its work ends, whichever way, and a call that started sending is then held by the store.
 */
export function takeAddress (store: Pick<SeriesStore, 'holds' | 'reserve'>, address: string): () => void {
  if (store.holds(address)) throw addressInTheWay()
  const release = store.reserve(address)
  if (release === undefined) throw addressAwaitsAnswer()
  return release
}

async function startSeries (deps: WalletProvidersDeps, context: ProviderContext, parties: ServedParties, args: readonly unknown[]): Promise<SeriesProgress> {
  const asked = args[0] as { readonly chainId?: unknown, readonly steps?: unknown } | undefined
  if (!Array.isArray(asked?.steps) || asked.steps.length === 0) throw fail('invalid', 'a series needs a transaction')
  // The steps share one set of reads, so the site is counted for a few, and so the members share the chain, the fees and the count the nonces start from.
  const net = memoized(deps.reads.eth(context, parties))
  if (await net('chainId', []) !== asked.chainId) throw fail('invalid', 'the series is for another network than the browser uses')
  const { series: store } = deps
  if (store === undefined) {
    console.warn(`[wallet] a call of ${CODE} found no store of series`)
    throw fail('unavailable', 'no provider can answer this call now')
  }
  const owner = ownerOf(parties)
  // The records of a site are counted before anything is asked of the person or the Account: a site that fills them gets no sheet.
  if (store.kept(owner) >= MAX_KEPT_PER_OWNER) throw fail('limit', `${String(MAX_KEPT_PER_OWNER)} series are kept for this site already`)
  const crypto = activeCrypto(deps.cryptos, CODE, context)
  const session = await openSession(deps, crypto, CODE, context, 'key')
  // One series at a time sends from an address: its nonces follow one another from the next one, and a second would sign the ones the first still holds.
  const release = takeAddress(store, session.text)
  try {
    const place = async (member: readonly unknown[]) => await placeTransaction(placingOf(deps), { session, context, net, args: member, sendsLater: true })
    const signed = await signSeries(deps.flow, { session, context, crypto, net, ask: asked, place, caller: parties.caller, ...(parties.names === undefined ? {} : { names: parties.names }), ...(deps.nameCalls === undefined ? {} : { nameCalls: deps.nameCalls }) })
    const wire = deps.reads.series(parties)
    // What the person confirmed is read here and not before, once every signature is made: a grant that cannot be read is not held, so the series stops at its first step rather
    // than send for a site that may have lost its permission. One that ended with the site's last page does not stop it; one the person removed does (`series-grant.ts`).
    const watch = deps.seriesGrants?.(parties.caller, rootOf(parties)) ?? null
    try {
      return store.start(owner, {
        chainId: signed.chainId,
        site: rootOf(parties),
        signer: signed.signer,
        nonces: signed.nonces,
        bytes: signed.bytes,
        checks: signed.checks,
        wire: seriesWireOver(wire),
        read: wire.read,
        granted: async () => watch?.stands() === true,
        release: () => { watch?.release() }
      })
    } catch (error) {
      watch?.release()
      for (const each of signed.placed) each.unsigned()
      throw error
    }
  } finally {
    release()
  }
}

/** A series is a site's to ask, or an integration's for its site: the browser's own code (the EthFS node, the payments, the names caller) never asks one. */
export async function seriesCall (deps: WalletProvidersDeps, context: ProviderContext, parties: ServedParties, fn: string, args: readonly unknown[]): Promise<SeriesProgress | boolean | null> {
  if (parties.internal === true) throw fail('denied', 'this call is not allowed')
  const id = args[0]
  if (fn === 'seriesStatus') return typeof id === 'string' ? deps.series?.status(ownerOf(parties), id) ?? null : null
  if (fn === 'seriesCancel') return typeof id === 'string' && deps.series?.cancel(ownerOf(parties), id) === true
  return await startSeries(deps, context, parties, args)
}
