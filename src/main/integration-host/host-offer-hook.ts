// Where a package lends its host an offer, or values it keeps current (`host-offer.ts`), without core importing the package: the package fills it once, when it installs, under the principal
// whose host is to be offered; core reads it when it builds that host's spec. Before that, and in a unit test, no host is offered anything.
import type { OfferMaker, OfferValues } from './host-offer.js'

const makers = new Map<string, OfferMaker>()
const valueReaders = new Map<string, OfferValues>()

/** Lends the host of `principal` an offer at each of its starts, for as long as `make` answers one. */
export function lendHostOffer (principal: string, make: OfferMaker): void {
  makers.set(principal, make)
}

/** The maker for `principal`'s host, or undefined for a host with none. */
export function hostOfferOf (principal: string): OfferMaker | undefined {
  return makers.get(principal)
}

/** Lends the host of `principal` texts that `read` answers as they stand at each ask, for as long as the host runs: no start and no word of the page ends them. */
export function lendHostValues (principal: string, read: OfferValues): void {
  valueReaders.set(principal, read)
}

/** What `principal`'s host is lent to read at any moment, or undefined for a host with none. */
export function hostValuesOf (principal: string): OfferValues | undefined {
  return valueReaders.get(principal)
}

/** Takes every maker and every reader of values away; for a test. */
export function clearHostOffers (): void {
  makers.clear()
  valueReaders.clear()
}
