// Where a package lends its host an offer (`host-offer.ts`) without core importing the package: the package fills it once, when it installs, under the principal
// whose host is to be offered; core reads it when it builds that host's spec. Before that, and in a unit test, no host is offered anything.
import type { OfferMaker } from './host-offer.js'

const makers = new Map<string, OfferMaker>()

/** Lends the host of `principal` an offer at each of its starts, for as long as `make` answers one. */
export function lendHostOffer (principal: string, make: OfferMaker): void {
  makers.set(principal, make)
}

/** The maker for `principal`'s host, or undefined for a host with none. */
export function hostOfferOf (principal: string): OfferMaker | undefined {
  return makers.get(principal)
}

/** Takes every maker away; for a test. */
export function clearHostOffers (): void {
  makers.clear()
}
