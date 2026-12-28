// Where the build leaves the files of the sites it pre-installs, and how they are read back. Each site has a folder of its own under `packets/` beside the
// main build (`out/main/packets/<store>/`), the files as the site serves them; the main build itself carries only the folders' names, bundle hashes and what the build read of each (its namespaces, look, declarations and `package` block).
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { Integration, PackageInfo } from '../../contracts/index.js'
import type { PacketLook } from './look.js'

/** The folder of the packet store, relative to the main build's output. */
export const PACKETS_DIR = 'packets'

/**
 * What the build leaves in the browser's own code for one site: its folder in the packet store, the bundle hash its files must have, the namespaces its name-resolution integrations declare
 * (`namespaces.ts`), how it looks to the icon vetting (`look.ts`: its names, the digests of its marks), the declarations of the integrations its listing names and its `package` block
 * (`facts.ts`), read from the checked manifest when the build made the folder: a namespace stays closed and a name stays vetted whatever a run finds in the files, and a start reads
 * no file of the packet for what it declares.
 */
export interface EmbeddedPacket {
  readonly store: string
  readonly bundleHash: string
  readonly namespaces: readonly string[]
  readonly look: PacketLook
  readonly declarations: readonly Integration[]
  readonly info?: PackageInfo
}

/** The folder of the packet store that holds a vendored site (`resources/preinstalled-sites/<folder>/`), apart from every package's. */
export const siteStore = (folder: string): string => `site-${folder}`

async function filesUnder (folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true })
  return (await Promise.all(entries.map(async (entry) => entry.isDirectory() ? await filesUnder(join(folder, entry.name)) : [join(folder, entry.name)]))).flat()
}

/** Every file of `folder` by canonical path (a leading slash, forward slashes). Throws when there is no folder, or nothing in it. */
export async function readPacketFolder (folder: string): Promise<ReadonlyMap<string, Uint8Array>> {
  const paths = await filesUnder(folder)
  if (paths.length === 0) throw new Error(`${folder} holds no file`)
  return new Map(await Promise.all(paths.map(async (path) => [`/${relative(folder, path).split(sep).join('/')}`, new Uint8Array(await readFile(path))] as const)))
}
