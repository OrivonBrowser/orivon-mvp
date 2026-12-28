// The Swarm package as the build reads it, to make the site the browser pre-installs: the node's hidden page and its script (bundled from `integration/host.ts`), its picture, the reader's page and script (`reader/host.ts`), the files of the node
// as the build pins them (`resources/swarm-node/`, fetched by `scripts/build/fetch-local-nodes.mjs`), and the manifest that declares the node. Plain TypeScript: the build runs it without Electron.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import nodeManifest from '../../../resources/swarm-node/swarm-node.json'
import { SWARM_GUI, SWARM_ICON, SWARM_NODE_ENTRY, SWARM_NODE_SCRIPT_PATH, SWARM_READER_ENTRY, SWARM_READER_SCRIPT_PATH, swarmManifest } from './integration/declaration.js'
import { SWARM_GUI_PAGE } from './gui/page.js'
import { SWARM_GUI_SCRIPT_PATH } from './gui/paths.js'
import { SWARM_NODE_PAGE, SWARM_READER_PAGE } from './integration/pages.js'
import icon from './icon.png?inline'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

/** The pinned files of the node, by canonical path, read when the build asks for them. A build that fetched none says so. */
function nodeFiles (): Record<string, Uint8Array> {
  const fs = process.getBuiltinModule('node:fs')
  const path = process.getBuiltinModule('node:path')
  const folder = path.resolve('resources', nodeManifest.name)
  return Object.fromEntries(nodeManifest.files.map(({ name }) => {
    const file = path.join(folder, name)
    if (!fs.existsSync(file)) throw new Error(`${file} is missing: fetch the node's files first (node scripts/build/fetch-local-nodes.mjs)`)
    return [`/${name === 'LICENSE' ? 'swarm-node.LICENSE.txt' : name}`, new Uint8Array(fs.readFileSync(file))] as const
  }))
}

export const packet: PacketContent = {
  get pages () { return { [`/${SWARM_NODE_ENTRY}`]: SWARM_NODE_PAGE, [`/${SWARM_READER_ENTRY}`]: SWARM_READER_PAGE, [`/${SWARM_GUI}`]: SWARM_GUI_PAGE, [`/${SWARM_ICON}`]: bytesOfDataUrl(icon), ...nodeFiles() } },
  scripts: { [SWARM_NODE_SCRIPT_PATH]: 'src/packages/swarm/integration/host.ts', [SWARM_READER_SCRIPT_PATH]: 'src/packages/swarm/reader/host.ts', [SWARM_GUI_SCRIPT_PATH]: 'src/packages/swarm/gui/gui.ts' },
  manifest: swarmManifest
}
