// Where a package lends its host an offer, or values it keeps current (`host-offer.ts`), without core importing the package: the package fills it once, when it installs, under the principal
// whose host is to be offered; core reads it when it builds that host's spec. Before that, and in a unit test, no host is offered anything.
import { OFFER_NOT_READY } from '../../integrations/host-offer-wire.js'
import type { Imported, OfferedFile } from '../../integrations/host-offer-wire.js'
import { offerFailed } from './host-offer.js'
import type { HostOffer, OfferFailed, OfferMaker, OfferReport, OfferValues } from './host-offer.js'

const makers = new Map<string, OfferMaker[]>()
const valueReaders = new Map<string, OfferValues>()
const reportTakers = new Map<string, OfferReport>()
const keptElsewhere = new Map<string, () => Promise<void>>()

/** Lends the host of `principal` an offer at each of its starts, for as long as `make` answers one. A host lent several is offered all of them as one. */
export function lendHostOffer (principal: string, make: OfferMaker): void {
  makers.set(principal, [...makers.get(principal) ?? [], make])
}

const isFailed = (answer: HostOffer | OfferFailed): answer is OfferFailed => 'failed' in answer

/**
 * The offers of several makers as one: "failed" while any failed, "not ready" while any is not, nothing once none has an offer, and otherwise every offer's files and texts together. A path
 * or a name two offers both list fails the host (`duplicate-offer`), since the page could not tell whose it is. The page's word is split: each offer hears only the files it listed.
 */
function combined (each: readonly OfferMaker[]): OfferMaker {
  return async () => {
    const answers = await Promise.all(each.map(async (make) => await make().catch((): OfferFailed => offerFailed('offer-error'))))
    const failed = answers.find((answer): answer is OfferFailed => answer !== undefined && answer !== OFFER_NOT_READY && isFailed(answer))
    if (failed !== undefined) return failed
    if (answers.includes(OFFER_NOT_READY)) return OFFER_NOT_READY
    const offers = answers.filter((answer): answer is HostOffer => answer !== undefined && answer !== OFFER_NOT_READY && !isFailed(answer))
    const [only] = offers
    if (only === undefined) return undefined
    if (offers.length === 1) return only
    const paths = offers.flatMap((offer) => offer.offered.files.map((file) => file.path))
    const names = offers.flatMap((offer) => Object.keys(offer.offered.values))
    if (new Set(paths).size !== paths.length || new Set(names).size !== names.length) return offerFailed('duplicate-offer')
    const ownerOf = (path: string): HostOffer | undefined => offers.find((offer) => offer.offered.files.some((file) => file.path === path))
    return {
      get offered () { return { files: offers.flatMap((offer) => offer.offered.files), values: Object.assign({}, ...offers.map((offer) => offer.offered.values)) as Record<string, string> } },
      read: async (path) => await ownerOf(path)?.read(path),
      imported: async (said: Imported) => {
        let refused: unknown
        for (const offer of offers) {
          const mine = said.ok ? { ok: true as const, files: said.files.filter((file: OfferedFile) => offer.offered.files.some((listed) => listed.path === file.path)) } : said
          try {
            await offer.imported(mine)
          } catch (error) {
            refused ??= error
          }
        }
        if (refused !== undefined) throw refused
      }
    }
  }
}

/** The maker for `principal`'s host, or undefined for a host with none. */
export function hostOfferOf (principal: string): OfferMaker | undefined {
  const lent = makers.get(principal)
  return lent === undefined ? undefined : lent.length === 1 ? lent[0] : combined(lent)
}

/** Lends the host of `principal` texts that `read` answers as they stand at each ask, for as long as the host runs: no start and no word of the page ends them. */
export function lendHostValues (principal: string, read: OfferValues): void {
  valueReaders.set(principal, read)
}

/** What `principal`'s host is lent to read at any moment, or undefined for a host with none. */
export function hostValuesOf (principal: string): OfferValues | undefined {
  return valueReaders.get(principal)
}

/** Lends the host of `principal` a door to tell its package about itself, for as long as the host runs: `take` is handed each report the page makes (`withReport`). */
export function lendHostReport (principal: string, take: OfferReport): void {
  reportTakers.set(principal, take)
}

/** Who takes what `principal`'s host reports, or undefined for a host with none. */
export function hostReportOf (principal: string): OfferReport | undefined {
  return reportTakers.get(principal)
}

/**
 * Lends the browser what deletes the data of `principal` that its package has still to bring into the host's own storage, such as what an earlier version kept at another address. "Delete its data" runs it
 * before it clears the host's session, so an offer made later finds nothing to bring back. It rejects when something may be left.
 */
export function lendDeleteKeptElsewhere (principal: string, remove: () => Promise<void>): void {
  keptElsewhere.set(principal, remove)
}

/** What deletes the data of `principal` kept outside its host's storage, or undefined for one that has none. */
export function deleteKeptElsewhereOf (principal: string): (() => Promise<void>) | undefined {
  return keptElsewhere.get(principal)
}

/** Takes every maker and every reader of values away; for a test. */
export function clearHostOffers (): void {
  makers.clear()
  valueReaders.clear()
  reportTakers.clear()
  keptElsewhere.clear()
}
