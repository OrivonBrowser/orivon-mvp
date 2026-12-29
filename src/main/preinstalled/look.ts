// What a packet looks like to the icon vetting: the names its manifest and declarations carry, the digest of each icon and picture it ships, and the services its own mark stands
// for. The build reads it from the checked manifest and embeds it (`embedded.ts`), so the look holds every packet whatever its files are when the browser runs. Pure, no Electron.
import type { Manifest } from '../../contracts/index.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { digestOf, ownMarkWords } from '../integrations/icon-vetting.js'
import type { ShippedLook } from '../integrations/icon-vetting.js'

/** What the look of one packet holds, each list in full. */
export type PacketLook = Required<ShippedLook>

/** A look that holds nothing: a packet the build embedded no look for, or whose look the payload does not read. */
export const NO_LOOK: PacketLook = { names: [], marks: [], words: [] }

/**
 * The look of the site at `origin`: `manifest` is its checked manifest and `listed` the files that manifest lists, by canonical path. An icon or picture the files do not hold adds no digest,
 * so a manifest that names one the build does not carry leaves the look without that mark and never fails.
 */
export function lookOf (origin: string, manifest: Manifest, listed: ReadonlyMap<string, Uint8Array>): PacketLook {
  const integrations = manifest.integrations ?? []
  const paths = [...integrations.map((declaration) => declaration.icon), manifest.package?.picture]
  const marks = paths.flatMap((path) => {
    const canonical = path === undefined ? null : entryCanonicalPath(origin, path)
    const bytes = canonical === null ? undefined : listed.get(canonical)
    return bytes === undefined ? [] : [digestOf(bytes)]
  })
  return { names: [manifest.name, ...integrations.map((declaration) => declaration.name)], marks, words: ownMarkWords(manifest.name, paths) }
}

const stringsOf = (value: unknown): string[] => Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

/** The look a payload entry carries: the strings of each of its three lists, none for a list it lacks. */
export function lookRead (entry: unknown): PacketLook {
  const held = typeof entry === 'object' && entry !== null ? entry as { readonly names?: unknown, readonly marks?: unknown, readonly words?: unknown } : {}
  return { names: stringsOf(held.names), marks: stringsOf(held.marks), words: stringsOf(held.words) }
}
