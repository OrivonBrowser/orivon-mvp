import { fitAddress } from '../link-status/fit-address.js'

/** `address` cut to at most `max` characters, the path first: the end of the host, which names the site, is always read. */
export function shortenAddress (address: string, max: number): string {
  return fitAddress(address, (candidate) => [...candidate].length <= max)
}
