// The files of the Nym package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): the hidden page that
// runs the tunnels, its Worker, the package's own page, the manifest, and the pinned client with its licences. The client's bytes are read
// when the build asks for them and checked against their pins (`pins.ts`). Nothing here is tied to Electron.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { GUI_PAGE, GUI_SCRIPT_PATH, ICON, PAGE_ENTRY, PAGE_SCRIPT_PATH, WORKER_SCRIPT_PATH } from './paths.js'
import { NYM_PAGE } from './integration/document.js'
import { NYM_GUI_PAGE } from './gui/page.js'
import { nymManifest } from './manifest.js'
import { checkedPin, NYM_PINS, NYM_PINS_FOLDER } from './pins.js'
import icon from './icon.png?inline'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (character) => character.charCodeAt(0))

/** The served name of a pinned file: the licences keep their own, under a name that says whose they are. */
const servedName = (name: string): string => name === 'LICENSE' ? 'nym.LICENSE.txt' : name === 'THIRD_PARTY_LICENSES' ? 'nym.THIRD_PARTY_LICENSES.txt' : name

/** The client's files the packet carries: the module, its licences, and nothing the page does not need. */
const CARRIED = new Set(['smolmix_wasm.js', 'smolmix_wasm_bg.wasm', 'LICENSE', 'THIRD_PARTY_LICENSES'])

function clientFiles (): Record<string, Uint8Array> {
  const fs = process.getBuiltinModule('node:fs')
  const path = process.getBuiltinModule('node:path')
  const crypto = process.getBuiltinModule('node:crypto')
  const folder = path.resolve('resources', NYM_PINS_FOLDER)
  const read = (name: string): Uint8Array | undefined => {
    const file = path.join(folder, name)
    return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : undefined
  }
  const sha256 = (bytes: Uint8Array): string => crypto.createHash('sha256').update(bytes).digest('hex')
  return Object.fromEntries(NYM_PINS.filter(({ name }) => CARRIED.has(name)).map((pin) => [`/${servedName(pin.name)}`, checkedPin(pin, read, sha256)] as const))
}

export const packet: PacketContent = {
  get pages () {
    return { [`/${PAGE_ENTRY}`]: NYM_PAGE, [`/${GUI_PAGE}`]: NYM_GUI_PAGE, [`/${ICON}`]: bytesOfDataUrl(icon), ...clientFiles() }
  },
  scripts: {
    [PAGE_SCRIPT_PATH]: 'src/packages/nym/integration/page.ts',
    [WORKER_SCRIPT_PATH]: 'src/packages/nym/integration/tunnel-worker.ts',
    [GUI_SCRIPT_PATH]: 'src/packages/nym/gui/gui.ts'
  },
  manifest: nymManifest
}
