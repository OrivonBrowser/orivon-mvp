// The files of the search package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): one page, the ten engines'
// icons and the manifest that declares the engines. Nothing here is tied to Electron: the build runs this file in a plain context, so an SVG is imported
// as text and a PNG as a `data:` URL, which is read back as bytes.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { SEARCH_ENTRY, SEARCH_PAGE, searchManifest } from './integration/declaration.js'
import { ICONS_DIR } from './integration/engines.js'
import bing from './icons/bing.svg?raw'
import brave from './icons/brave.svg?raw'
import duckduckgo from './icons/duckduckgo.svg?raw'
import ecosia from './icons/ecosia.png?inline'
import explore from './icons/explore.svg?raw'
import google from './icons/google.png?inline'
import mojeek from './icons/mojeek.svg?raw'
import orivonSearch from './icons/orivon-search.svg?raw'
import qwant from './icons/qwant.png?inline'
import startpage from './icons/startpage.svg?raw'

/** The bytes of a `data:` URL the bundler made of a file. */
const bytesOf = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (character) => character.charCodeAt(0))

export const packet: PacketContent = {
  pages: {
    [`/${SEARCH_ENTRY}`]: SEARCH_PAGE,
    [`/${ICONS_DIR}/orivon-search.svg`]: orivonSearch,
    [`/${ICONS_DIR}/explore.svg`]: explore,
    [`/${ICONS_DIR}/duckduckgo.svg`]: duckduckgo,
    [`/${ICONS_DIR}/startpage.svg`]: startpage,
    [`/${ICONS_DIR}/brave.svg`]: brave,
    [`/${ICONS_DIR}/ecosia.png`]: bytesOf(ecosia),
    [`/${ICONS_DIR}/qwant.png`]: bytesOf(qwant),
    [`/${ICONS_DIR}/mojeek.svg`]: mojeek,
    [`/${ICONS_DIR}/bing.svg`]: bing,
    [`/${ICONS_DIR}/google.png`]: bytesOf(google)
  },
  scripts: {},
  manifest: searchManifest
}
