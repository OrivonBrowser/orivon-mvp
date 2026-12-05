// The files the packages' listings name as preferences a private session starts with a copy of (`PacketListing.preferenceFiles`), each name once, in the order the list gives them. Core names no
// package: the names are read from the data the list holds. Kept apart from `listed.ts` so that what asks it loads the list and no more.
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import type { PacketListing } from '../shipped-bundle/packet.js'

export function preferenceFilesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly string[] {
  return [...new Set(packets.flatMap((packet) => packet.preferenceFiles ?? []))]
}
