// Where the way to list the addresses this browser published for a site is kept for the signing sheet of a name system's call, which tells the person whether a new
// value is one of them. The listing is made by the services that publish, which start apart from the wallet. Electron-free.
import { encodeContenthash } from '../../protocols/ens/contenthash-encode.js'

/** Whom the listing is for and how long it has. */
export interface PublishedFor {
  /** The principal of the site the call serves. */
  readonly caller: string
  readonly origin: string | undefined
  /** The page's web contents, when a page started the call. */
  readonly sender: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
}

/** The addresses published for the caller, each spelled as a contenthash spells it. */
export type PublishedAddresses = (call: PublishedFor) => Promise<readonly string[]>

let seated: PublishedAddresses | undefined

export function seatPublishedAddresses (listing: PublishedAddresses): void {
  seated = listing
}

/** The listing once the publishing services have started; undefined before, and in a process that did not start them. */
export const seatedPublishedAddresses = (): PublishedAddresses | undefined => seated

/** Addresses spelled as a contenthash spells them, which is how a call's new value is read; an address that is no contenthash is left out. */
export const spelledAsContenthash = (addresses: readonly string[]): string[] => addresses.flatMap((address) => {
  const encoded = encodeContenthash(address)
  return encoded.ok ? [encoded.address] : []
})
