// The ENS package as the build reads it to make its site: the hidden page of the resolver and the page of the record page, the icon, the scripts bundled from their sources, and the manifest that declares
// both integrations. Read without Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ENS_ENTRY, ENS_ICON, ENS_SCRIPT_PATH } from './integration/declaration.js'
import { ENS_ICON_FILE, ENS_PAGE } from './integration/pages.js'
import { ensManifest } from './manifest.js'
import { ENS_RECORDS_ENTRY, ENS_RECORDS_SCRIPT_PATH } from './records/declaration.js'
import { ENS_RECORDS_PAGE } from './records/pages.js'

export const packet: PacketContent = {
  pages: { [`/${ENS_ENTRY}`]: ENS_PAGE, [`/${ENS_RECORDS_ENTRY}`]: ENS_RECORDS_PAGE, [`/${ENS_ICON}`]: ENS_ICON_FILE },
  scripts: { [ENS_SCRIPT_PATH]: 'src/packages/ens/integration/host.ts', [ENS_RECORDS_SCRIPT_PATH]: 'src/packages/ens/records/page.ts' },
  manifest: ensManifest
}
