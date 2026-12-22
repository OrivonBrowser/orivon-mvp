// The files of this package's site, as the build reads them to make the packet `orivon.models` (`src/main/preinstalled/`): the two documents, the scripts bundled from their sources, the pictures, and
// the manifest that declares the integration. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { MODELS_ENTRY, MODELS_GUI, MODELS_GUI_SCRIPT_PATH, MODELS_ICON, MODELS_SCRIPT_PATH, modelsManifest } from './integration/declaration.js'
import { MODELS_GUI_PAGE, MODELS_PAGE } from './integration/pages.js'

/** The sources of the page scripts, relative to the repository root. */
const HOST_SOURCE = 'src/packages/models/integration/models-host.ts'
const GUI_SOURCE = 'src/packages/models/gui/gui.ts'

/** The mark of each service a connection can be of, served as `marks/<name>.png`; the package's page shows it beside a connection. */
const MARKS = ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'ollama'] as const

export const packet: PacketContent = {
  pages: { [`/${MODELS_ENTRY}`]: MODELS_PAGE, [`/${MODELS_GUI}`]: MODELS_GUI_PAGE },
  scripts: { [MODELS_SCRIPT_PATH]: HOST_SOURCE, [MODELS_GUI_SCRIPT_PATH]: GUI_SOURCE },
  files: {
    [`/${MODELS_ICON}`]: 'src/packages/models/integration/icon.svg',
    ...Object.fromEntries(MARKS.map((name) => [`/marks/${name}.png`, `src/packages/models/integration/marks/${name}.png`]))
  },
  manifest: modelsManifest
}
