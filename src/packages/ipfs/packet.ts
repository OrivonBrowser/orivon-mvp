// The IPFS package as a packet: the files of the site it is pre-installed from. The page, its script and the Worker that holds its files are bundled from their
// sources by the build; the node's own files (jco's output) are read from where `scripts/build/fetch-local-nodes.mjs` put them, each checked against the pin, so
// the bundle's hash covers the exact bytes the page then checks again. The build bundles this file for the browser's module rules and runs it with no `require`, so it
// takes Node's modules from `process.getBuiltinModule`, when it reads files, and imports none.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import type { PinnedFile } from '../../protocols/local-node/protocol.js'
import { IPFS_ICON, NODE_ENTRY, NODE_SCRIPT_PATH, STORAGE_WORKER_PATH } from './node/declaration.js'
import { NODE_PAGE } from './node/pages.js'
import { IPFS_GUI, IPFS_GUI_SCRIPT_PATH } from './gui/paths.js'
import { IPFS_GUI_PAGE } from './gui/page.js'
import { READER_ENTRY, READER_SCRIPT_PATH } from './integration/declaration.js'
import { READER_PAGE } from './integration/pages.js'
import { TUNNEL_ENTRY, TUNNEL_SCRIPT_PATH } from './tunnel/declaration.js'
import { TUNNEL_PAGE } from './tunnel/pages.js'
import { PINNING_ENTRY, PINNING_SCRIPT_PATH } from './pinning/declaration.js'
import { PINNING_PAGE } from './pinning/pages.js'
import { ipfsManifest } from './manifest.js'
import icon from './icon.svg?raw'
import { NODE_PINS } from './node/pins.js'

/** Where the node's files are: the folder `ORIVON_IPFS_NODE_DIR` names, else the build's own. */
export function nodeFilesDirectory (env: NodeJS.ProcessEnv = process.env): string {
  return env['ORIVON_IPFS_NODE_DIR'] ?? process.getBuiltinModule('node:path').resolve(process.cwd(), 'resources', 'ipfs-node')
}

/** The node's files, by canonical path, each read from `directory` and checked against its pin. Throws naming the first file that is missing or is not the pinned one. */
export function nodeFiles (directory: string, pins: readonly PinnedFile[]): Record<string, Uint8Array> {
  const { createHash } = process.getBuiltinModule('node:crypto')
  const { readFileSync } = process.getBuiltinModule('node:fs')
  const { join } = process.getBuiltinModule('node:path')
  const files: Record<string, Uint8Array> = {}
  for (const pin of pins) {
    let bytes: Buffer
    try {
      bytes = readFileSync(join(directory, pin.name))
    } catch {
      throw new Error(`the IPFS node's ${pin.name} is not in ${directory}: run node scripts/build/fetch-local-nodes.mjs, or name a folder that holds the build in ORIVON_IPFS_NODE_DIR`)
    }
    if (bytes.length !== pin.bytes || createHash('sha256').update(bytes).digest('hex') !== pin.sha256) throw new Error(`the IPFS node's ${pin.name} is not the file the build pins`)
    files[`/${pin.name}`] = new Uint8Array(bytes)
  }
  return files
}

/** The packet for the node files in `directory`: they are read when the build asks for the pages, so a module that only imports this reads none. */
export function createPacket (directory: () => string, pins: readonly PinnedFile[] = NODE_PINS.files): PacketContent {
  return {
    get pages () { return { [`/${NODE_ENTRY}`]: NODE_PAGE, [`/${READER_ENTRY}`]: READER_PAGE, [`/${TUNNEL_ENTRY}`]: TUNNEL_PAGE, [`/${PINNING_ENTRY}`]: PINNING_PAGE, [`/${IPFS_GUI}`]: IPFS_GUI_PAGE, [`/${IPFS_ICON}`]: icon, ...nodeFiles(directory(), pins) } },
    scripts: {
      [NODE_SCRIPT_PATH]: 'src/packages/ipfs/node/page.ts',
      [STORAGE_WORKER_PATH]: 'src/packages/ipfs/node/storage/worker.ts',
      [READER_SCRIPT_PATH]: 'src/packages/ipfs/integration/host.ts',
      [TUNNEL_SCRIPT_PATH]: 'src/packages/ipfs/tunnel/host.ts',
      [PINNING_SCRIPT_PATH]: 'src/packages/ipfs/pinning/host.ts',
      [IPFS_GUI_SCRIPT_PATH]: 'src/packages/ipfs/gui/gui.ts'
    },
    manifest: ipfsManifest
  }
}

export const packet: PacketContent = createPacket(() => nodeFilesDirectory())
