// The files the packages' listings name as preferences a private session starts with a copy of (`PacketListing.preferenceFiles`), each name once, in the order the list gives them. Core names no
// package: the names are read from the data the list holds. Kept apart from `listed.ts` so that what asks it loads the list and no more.
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { copyPackagePreferences } from '../launch/package-preferences.js'
import type { PacketListing } from '../shipped-bundle/packet.js'

export function preferenceFilesOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly string[] {
  return [...new Set(packets.flatMap((packet) => packet.preferenceFiles ?? []))]
}

/**
 * Carries the preference files into the private session this process made for itself (`from` is the opening profile's directory, `into` the session's), once the listings that name them are
 * loaded: `start-launch.ts` makes that session before they are. The copy runs when this is called. A file that cannot be carried says why and ends the process through `exit`, so no window
 * opens on a session that began without a preference the profile holds; the promise it returns then rejects, so nothing after it runs.
 */
export function carryPreferencesOrExit (from: string, into: string, exit: (code: number) => void, packets: readonly PacketListing[] = PREINSTALLED_PACKETS): Promise<void> {
  try {
    copyPackagePreferences(from, into, preferenceFilesOf(packets))
  } catch (error) {
    console.error(`[private] the private session could not be set up: ${error instanceof Error ? error.message : String(error)}`)
    exit(1)
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
  return Promise.resolve()
}
