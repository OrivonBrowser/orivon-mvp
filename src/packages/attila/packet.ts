// Attila's packet: the files of the site this package is built into, which the browser adds at a profile's first start and which stay an added copy afterwards. A one-paragraph
// entry page (a site needs one), the icon, and the manifest. Data only: the build reads this file with no Electron and no `require`, so the icon comes in by Vite import.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ATTILA_ENTRY, ATTILA_ICON, attilaManifest } from './integration/declaration.js'
import icon from './integration/icon.png?inline'

const ENTRY_PAGE = '<!doctype html>\n<meta charset="utf-8">\n<title>Attila</title>\n<p>Attila is the Web3 Score provider that comes with Orivon. It has no page of its own: the browser asks it what it judges of the websites and integrations you open.</p>\n'

/** The bytes of a `data:` URL's base64 body. */
const bytesOf = (dataUrl: string): Uint8Array => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: {
    [`/${ATTILA_ENTRY}`]: ENTRY_PAGE,
    [`/${ATTILA_ICON}`]: bytesOf(icon)
  },
  scripts: {},
  manifest: attilaManifest
}
