// The packet store's folders, their bundle hashes, the namespaces they declare, their look, their declarations and their `package` blocks, as the build left them in the browser's own code. The main build replaces the name below with the
// list as JSON text (electron.vite.config.ts, `embedPayload`); a run that never went through that build has none, and no site is added. The files are
// not here: they are in the packet store beside the build (`./store.ts`).
import { embeddedPayload } from '../shipped-bundle/embedded.js'
import { declarationsRead, infoRead } from './facts.js'
import { lookRead } from './look.js'
import type { EmbeddedPacket } from './store.js'

declare const __ORIVON_PREINSTALLED_SITES__: string

/** The namespaces of one entry of the payload: the strings of its list, none when it holds no list. */
const namespacesOf = (entry: { readonly namespaces?: unknown }): readonly string[] => Array.isArray(entry.namespaces) ? entry.namespaces.filter((namespace): namespace is string => typeof namespace === 'string') : []

/** The packets of the payload the build embedded, as `parsed` (its JSON text parsed) holds them: each member is read defensively, so a payload of an older shape gives what it can. */
export const packetsRead = (parsed: unknown): readonly EmbeddedPacket[] => Array.isArray(parsed) ? (parsed as EmbeddedPacket[]).map((entry) => {
  const info = infoRead(entry)
  return { store: entry.store, bundleHash: entry.bundleHash, namespaces: namespacesOf(entry), look: lookRead((entry as { readonly look?: unknown }).look), declarations: declarationsRead(entry), ...(info === undefined ? {} : { info }) }
}) : []

/** The packets this build carries, one for each site it pre-installs; none when the build embedded none. */
export const embeddedPackets: () => readonly EmbeddedPacket[] = embeddedPayload(() => __ORIVON_PREINSTALLED_SITES__, packetsRead, () => [])
