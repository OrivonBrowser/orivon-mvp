// Which sites this run adds at a profile's first start, and where each one's files are read from. An ordinary build adds the packages and the sites its
// lists name, reading each from its folder of the packet store. A test build adds none unless a spec asks (`ORIVON_TEST_PREINSTALLED_SITES`: `list` for what
// the build lists, or the path of a JSON file holding `{ sites: [{ site, directory }] }`, each `directory` a folder of the site's files), so a spec that is about
// something else starts from the profile it always did. The variable is read only where the compiled-in flag the developer grant uses is set:
// scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { embeddedPackets } from './embedded.js'
import { PREINSTALLED_PACKETS } from './packets.js'
import { PREINSTALLED_SITES } from './sites.js'
import type { PreinstalledSite } from './sites.js'
import { PACKETS_DIR, readPacketFolder, siteStore } from './store.js'
import type { EmbeddedPacket } from './store.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface ListedSite {
  /** The site as the list records it; for a package, with the bundle hash the build embedded. */
  readonly site: PreinstalledSite
  /** Reads the site's files, which the caller checks against `site.bundleHash`. Absent when the build embedded none for the site, which refuses it where it is tried. */
  readonly read: (() => Promise<ReadonlyMap<string, Uint8Array>>) | undefined
}

/** The sites of `packets` and `sites`, each read from its folder of `storeDir` when `carried` has it. */
export function listSites (packets: readonly PacketListing[], sites: readonly PreinstalledSite[], carried: readonly EmbeddedPacket[], storeDir: string): readonly ListedSite[] {
  const from = (store: string, site: PreinstalledSite): ListedSite => {
    const found = carried.find((packet) => packet.store === store)
    return found === undefined ? { site, read: undefined } : { site: { ...site, bundleHash: found.bundleHash }, read: async () => await readPacketFolder(join(storeDir, store)) }
  }
  return [
    ...packets.map((packet) => from(packet.name, { address: packet.address, folder: packet.name, ids: packet.ids, bundleHash: '', publisher: packet.publisher })),
    ...sites.map((site) => from(siteStore(site.folder), site))
  ]
}

function compiled (): readonly ListedSite[] {
  return listSites(PREINSTALLED_PACKETS, PREINSTALLED_SITES, embeddedPackets(), join(import.meta.dirname, PACKETS_DIR))
}

export function listedSites (env: NodeJS.ProcessEnv = process.env): readonly ListedSite[] {
  if (!SEAM_ENABLED) return compiled()
  const asked = env['ORIVON_TEST_PREINSTALLED_SITES']?.trim()
  if (asked === undefined || asked === '') return []
  if (asked === 'list') return compiled()
  const { sites } = JSON.parse(readFileSync(asked, 'utf8')) as { readonly sites: ReadonlyArray<{ readonly site: PreinstalledSite, readonly directory: string }> }
  return sites.map(({ site, directory }) => ({ site, read: async () => await readPacketFolder(directory) }))
}
