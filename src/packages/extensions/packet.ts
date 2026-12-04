// The files of the extensions package's site, as the build turns them into a packet (`../../main/preinstalled/`): a page that says what the site is, the icon, the `.crx`
// the declaration pins and the manifest. The `.crx` is a file of the repository tree the build fetches (`scripts/build/fetch-bundled-extensions.mjs`), read as it is. Data only:
// the build runs this file without `require`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { EXTENSIONS_DECLARATIONS, EXTENSIONS_NAME, EXTENSIONS_SUMMARY, EXTENSIONS_TITLE, UBLOCK_ORIGIN_DECLARATION } from './integration/declaration.js'

const ENTRY = 'index.html'
const ICON = 'icon.png'
const VERSION = '1.0.0'

export const packet: PacketContent = {
  pages: {
    [`/${ENTRY}`]: `<!doctype html><meta charset="utf-8"><title>${EXTENSIONS_TITLE}</title><p>${EXTENSIONS_SUMMARY}</p>\n`
  },
  scripts: {},
  files: {
    [`/${ICON}`]: 'src/packages/extensions/icon.png',
    [`/${UBLOCK_ORIGIN_DECLARATION.crx}`]: `resources/default-profile/extensions/${UBLOCK_ORIGIN_DECLARATION.crx}`
  },
  manifest: (paths) => JSON.stringify({
    orivonApiVersion: 0,
    id: EXTENSIONS_NAME,
    name: EXTENSIONS_TITLE,
    version: VERSION,
    entry: ENTRY,
    assets: paths.filter((path) => path !== ENTRY),
    capabilities: {},
    package: { summary: EXTENSIONS_SUMMARY, picture: ICON },
    integrations: EXTENSIONS_DECLARATIONS
  }, null, 2)
}
