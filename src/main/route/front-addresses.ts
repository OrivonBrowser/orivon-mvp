// The one check an address passes before a front dials it on a name's behalf, whichever of the two ways the address was learned: an
// `address` answer of a name resolver, or what this computer's resolver gave for a name the person's order sent to the engine. A name is
// not on this computer's network, so it never reaches loopback, the local network or any other range T12 refuses; a test build may
// let a fixture answer loopback (`name-front-test-seam.ts`). Pure.

import { classifyAddress } from '../../broker/policy/address.js'
import { isPublicAddress } from '../../protocols/verifier-host/address-records.js'
import { frontLoopbackAllowed, frontLoopbackPort } from './name-front-test-seam.js'

/** Whether a front may dial `address`: an ordinary address of the internet, or, in a test build that asked for it, loopback. */
export function addressMayBeDialled (address: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (isPublicAddress(address)) return true
  return frontLoopbackAllowed(env) && classifyAddress(address) === 'loopback'
}

/** The addresses of `answers` a front may dial, in the order given. */
export function dialledAddresses (answers: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return answers.filter((address) => addressMayBeDialled(address, env))
}

/** The port a front dials at `address` for a name asked on `port`: the same, except that a test build may name the port its loopback fixture listens on. */
export function portDialledAt (address: string, port: number, env: Readonly<Record<string, string | undefined>> = process.env): number {
  return classifyAddress(address) === 'loopback' ? frontLoopbackPort(env) ?? port : port
}

/**
 * `url` about `address` instead of the name it names: the scheme and the port stay, the host becomes the address, an IPv6 one in brackets. A proxy
 * script asked about it is shown an address it cannot resolve to a name, which is the question for a connection dialled by address.
 */
export function urlAboutAddress (url: string, address: string): string {
  const about = new URL(url)
  about.hostname = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address
  return about.href
}
