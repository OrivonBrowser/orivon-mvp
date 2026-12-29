// What a packet's checked manifest says of the packet besides its namespaces (`namespaces.ts`) and its look (`look.ts`): the declarations of the integrations its listing names by id, and its
// `package` block. The build reads them once, when it makes the packet's folder, and embeds them (`embedded.ts`), so a start reads no file of a packet for them. Pure, no Electron.
import type { Integration, Manifest, PackageInfo } from '../../contracts/index.js'

/** What one packet's manifest says of itself that a start reads: both as the manifest gave them. */
export interface PacketFacts {
  /** The declarations of the integrations the packet's listing names by id, in the manifest's order. */
  readonly declarations: readonly Integration[]
  /** The manifest's `package` block; absent when the manifest has none. */
  readonly info?: PackageInfo
}

/** The facts of `manifest`, the checked manifest of a packet whose listing names `ids`. */
export function factsOf (manifest: Manifest, ids: readonly string[]): PacketFacts {
  return { declarations: (manifest.integrations ?? []).filter((declaration) => ids.includes(declaration.id)), ...(manifest.package === undefined ? {} : { info: manifest.package }) }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The declarations a payload entry carries: the objects of its list that have a type and an id, none for a list it lacks. */
export function declarationsRead (entry: unknown): readonly Integration[] {
  const held = isObject(entry) ? entry['declarations'] : undefined
  return Array.isArray(held) ? held.filter((one): one is Integration => isObject(one) && typeof one['type'] === 'string' && typeof one['id'] === 'string') : []
}

/** The `package` block a payload entry carries: its text members, none when the entry has no block. */
export function infoRead (entry: unknown): PackageInfo | undefined {
  const held = isObject(entry) ? entry['info'] : undefined
  return isObject(held) ? Object.fromEntries(Object.entries(held).filter(([, value]) => typeof value === 'string')) as PackageInfo : undefined
}
