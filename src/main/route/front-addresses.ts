// The one check an address passes before a front dials it on a name's behalf, whichever of the two ways the address was learned: an
// `address` answer of a name resolver, or what this computer's resolver gave for a name the person's order sent to the engine. A name is
// not on this computer's network, so it never reaches loopback, the local network or any other range T12 refuses; a test build may
// let a fixture answer loopback (`name-front-test-seam.ts`). Pure.

import { classifyAddress } from '../../broker/policy/address.js'
import { isPublicAddress } from '../../protocols/verifier-host/address-records.js'
import { frontLoopbackAllowed } from './name-front-test-seam.js'

/** Whether a front may dial `address`: an ordinary address of the internet, or, in a test build that asked for it, loopback. */
export function addressMayBeDialled (address: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (isPublicAddress(address)) return true
  return frontLoopbackAllowed(env) && classifyAddress(address) === 'loopback'
}

/** The addresses of `answers` a front may dial, in the order given. */
export function dialledAddresses (answers: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return answers.filter((address) => addressMayBeDialled(address, env))
}
