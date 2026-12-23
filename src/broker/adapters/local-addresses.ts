// `orivon.net.localAddresses`'s reading of this computer, from node:os. Only
// the address and its family leave here: the card's name, hardware address and
// netmask stay behind. IPv4 only, as `udpBind` and `listen` are: nothing is
// reached over IPv6, and a global IPv6 address is the computer's public one,
// the same on every site that reads it.

import { networkInterfaces } from 'node:os'
import type { LookupAddress } from '../../contracts/index.js'
import { isLoopbackTarget } from '../policy/connect-routed.js'

export function localAddresses (cards: ReturnType<typeof networkInterfaces> = networkInterfaces()): readonly LookupAddress[] {
  const found = new Map<string, LookupAddress>()
  for (const { address, family, internal } of Object.values(cards).flatMap((list) => list ?? [])) {
    if (family !== 'IPv4' || internal || isLoopbackTarget(address)) continue
    found.set(address, { address, family })
  }
  return [...found.values()]
}
