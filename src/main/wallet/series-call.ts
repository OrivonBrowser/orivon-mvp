// The calls a Crypto's `prepare` answers as several transactions (`manyCall`) or as one about a record of them the browser keeps (`recordCall`), over the records of series
// (`series-store.ts`): signed after one confirmation and sent in order, then read or stopped by id, by the caller and the site it works for and no one else. Neither is ever asked
// for by the browser's own callers. What a site is answered is a record with no signed byte in it; the bytes stay in the record until the series ends.
import { fail } from '../../broker/errors.js'
import type { StandardCode } from '../../contracts/index.js'
import type { ServedParties } from '../standards/standard-router.js'
import type { EthNetCall } from '../../wallet/net-call.js'
import { rootOf } from './asking-place.js'
import type { WalletProvidersDeps } from './crypto-provider.js'
import { seriesWireOver, MAX_KEPT_PER_OWNER } from './series-store.js'
import type { SeriesProgress, SeriesStore } from './series-store.js'
import { SERIES_GROUP, signMany } from './sign-many.js'
import type { ManyDeps, ManyJob, PlaceStep } from './sign-many.js'
import { addressAwaitsAnswer, addressInTheWay, placingOf } from './site-transaction.js'
import { lineFrom, takePlace, Unplaceable } from './places.js'
import type { Line } from './places.js'
import type { Session } from './wallet-session.js'
import type { CryptoMoney, MoneySource } from './crypto-money.js'

/** The reads of one run made once and answered again to every step, so the steps share one chain id and one set of fees and the site is counted for four reads, not four hundred. */
function memoized (net: EthNetCall): EthNetCall {
  const answers = new Map<string, Promise<unknown>>()
  return async (fn, args) => {
    const key = `${fn}\n${JSON.stringify(args)}`
    const known = answers.get(key)
    if (known !== undefined) return await known
    const asked = net(fn, args)
    answers.set(key, asked)
    return await asked
  }
}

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

/** What the calls about several transactions use beside the sheet's own parts. */
export type ManyCallDeps = ManyDeps & Pick<WalletProvidersDeps, 'cryptos' | 'series' | 'seriesGrants' | 'reads' | 'nonces' | 'log'>

/**
 * Where the steps of a run from `session`'s address take their places: the first asks the Crypto for the line, and the others stand in a row behind it on the same count of the
 * address. A step the Crypto cannot place ends the call: nothing is signed that another could be signed at.
 */
function stepPlacer (deps: ManyCallDeps, job: ManyJob): PlaceStep {
  const { session, context, crypto } = job
  const serving = deps.cryptos?.placesFor?.(crypto.code as StandardCode, context)
  const later = (signal: AbortSignal): CryptoMoney | undefined => deps.cryptos?.placesFor?.(crypto.code as StandardCode, { onBehalfOf: rootOf(job.parties), signal })
  let line: Promise<Line | undefined> | undefined
  return async (operation, given) => {
    if (serving === undefined) return undefined
    const asked = async (): Promise<Line | undefined> => {
      line ??= lineFrom(serving, later, operation, fromOf(session)).then((first) => {
        if (first === undefined) return undefined
        let count: Promise<number> | undefined
        return { ...first, next: async () => await (count ??= first.next()) }
      })
      return await line
    }
    try {
      return await takePlace(placingOf(deps), { session, context, line: asked, sendsLater: true, ...(given === undefined ? {} : { given }) })
    } catch (error) {
      throw error instanceof Unplaceable ? error.reason : error
    }
  }
}

const fromOf = (session: Session): MoneySource => ({ ...session.source, address: session.text, ...(session.address.format === undefined ? {} : { format: session.address.format }) })

/**
 * A call a Crypto's `prepare` answered as several transactions (`many`): signed after one confirmation and handed to the store that sends them in order. The group of the
 * function called says what the sheet shows and which grant stands for the sending. A series is read step by step and guarded by its conditions; any other is a plan, which
 * counts a step as mined when the data contract it creates is already there.
 */
export async function manyCall (deps: ManyCallDeps, job: ManyJob): Promise<SeriesProgress> {
  const { session, context, parties, group } = job
  if (parties.internal === true) throw fail('denied', 'this call is not allowed')
  const { series: store } = deps
  if (store === undefined) {
    console.warn('[wallet] a call for several transactions found no store of series')
    throw fail('unavailable', 'no provider can answer this call now')
  }
  const owner = ownerOf(parties)
  // The records of a caller are counted before anything is asked of the person or the Account: one that fills them gets no sheet.
  if (store.kept(owner) >= MAX_KEPT_PER_OWNER) throw fail('limit', `${String(MAX_KEPT_PER_OWNER)} plans and series are kept for this caller already`)
  // The steps share one set of reads, so the caller is counted for a few, and so the steps share the chain, the fees and the count the nonces start from.
  const net = memoized(deps.reads.eth(context, parties))
  // One series or plan at a time sends from an address: its nonces follow one another from the next one, and a second would sign the ones the first still holds.
  const release = takeAddress(store, session.text)
  try {
    const signed = await signMany(deps, job, stepPlacer(deps, job), async () => await net('chainId', []))
    const wire = deps.reads.series(parties)
    // What the person confirmed is read here and not before, once every signature is made: a grant that cannot be read is not held, so the sending stops at its first step
    // rather than go on for a caller that may have lost its permission. One that ended with the site's last page does not stop it; one the person removed does (`series-grant.ts`).
    const watch = deps.seriesGrants?.(parties.caller, rootOf(parties), group) ?? null
    try {
      return store.start(owner, {
        chainId: signed.chainId,
        ...(signed.network === undefined ? {} : { network: signed.network }),
        site: rootOf(parties),
        signer: signed.signer,
        nonces: signed.nonces,
        bytes: signed.bytes,
        wire: seriesWireOver(wire),
        granted: async () => watch?.stands() === true,
        release: () => { watch?.release() },
        ...(group === SERIES_GROUP
          ? { checks: signed.checks, read: wire.read }
          : {
              // A data contract another transaction created meanwhile reverts the step that creates it, and the content is there all the same: the step counts as mined.
              afterReceipt: async (at: number, _receipt: unknown, signal: AbortSignal) => {
                const pointer = signed.pointers[at]
                if (pointer === null || pointer === undefined) return false
                const code = await wire.read('getCode', [pointer, 'latest'], signal)
                return code instanceof Uint8Array && code.length > 0
              }
            })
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

/** A call a Crypto's `prepare` answered as one about a record the browser keeps (`record`): how it stands, or to stop it, for its owner and no one else. */
export function recordCall (deps: Pick<WalletProvidersDeps, 'series'>, job: { readonly parties: ServedParties, readonly do: 'status' | 'cancel', readonly id: string }): SeriesProgress | boolean | null {
  const { parties, id } = job
  if (parties.internal === true) throw fail('denied', 'this call is not allowed')
  return job.do === 'status'
    ? deps.series?.status(ownerOf(parties), id) ?? null
    : deps.series?.cancel(ownerOf(parties), id) === true
}
