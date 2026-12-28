// The files of the Claude Code package's site as the build reads them, without Electron: the hidden page, the package's own page, their scripts, the picture and the
// manifest. No start adds the package: it runs a program as the person, so the person adds it from the package's page.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { CLAUDE_CODE_ENTRY, CLAUDE_CODE_GUI, CLAUDE_CODE_GUI_SCRIPT_PATH, CLAUDE_CODE_ICON, CLAUDE_CODE_SCRIPT_PATH, claudeCodeManifest } from './integration/declaration.js'
import { CLAUDE_CODE_GUI_PAGE, CLAUDE_CODE_PAGE } from './integration/pages.js'
import icon from './icon.png?inline'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: { [`/${CLAUDE_CODE_ENTRY}`]: CLAUDE_CODE_PAGE, [`/${CLAUDE_CODE_GUI}`]: CLAUDE_CODE_GUI_PAGE, [`/${CLAUDE_CODE_ICON}`]: bytesOfDataUrl(icon) },
  scripts: { [CLAUDE_CODE_SCRIPT_PATH]: 'src/packages/claude-code/integration/host.ts', [CLAUDE_CODE_GUI_SCRIPT_PATH]: 'src/packages/claude-code/gui/page.ts' },
  manifest: claudeCodeManifest
}
