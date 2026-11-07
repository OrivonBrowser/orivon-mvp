// The preload of the built-in agent's panel (src/main/agent-panel/agent-panel.ts), and of nothing else. It stands `window.orivonAgentPanel` only in
// the main frame, and only when the document is exactly the address the browser opened the panel at. The panel can hand over the files it was
// sent and ask the browser to save them as a folder. It cannot choose the folder: the browser asks the person, through its own picker, and
// writes nothing the person did not press for. Whether the press that asked is still fresh is read here, where the page's own script cannot
// change it, and said to the browser. The reply waits for the person's choice, so its bound is a long one.
import { contextBridge, ipcRenderer } from 'electron'
import { AGENT_PANEL_CHANNEL, AGENT_PANEL_URL_ARGUMENT } from '../main/channels.js'
import { inMainFrame } from './frame.js'

/** How long a save waits for the browser: the person may take their time choosing a folder, and the browser ends it by answering. */
const REPLY_TIMEOUT_MS = 10 * 60_000

const expected = process.argv.find((argument) => argument.startsWith(AGENT_PANEL_URL_ARGUMENT))?.slice(AGENT_PANEL_URL_ARGUMENT.length)

if (inMainFrame() && expected !== undefined && location.href === expected) {
  contextBridge.exposeInMainWorld('orivonAgentPanel', {
    /** Saves `files` (`{ path, text }` each) as a folder the person picks. Resolves to how it ended: `{ outcome, files?, words? }`. */
    saveFolder: async (files: unknown): Promise<unknown> => {
      const pressed = navigator.userActivation.isActive
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the browser did not answer')) }, REPLY_TIMEOUT_MS) })
      try {
        return await Promise.race([ipcRenderer.invoke(AGENT_PANEL_CHANNEL, { type: 'save-folder', files, pressed }), late])
      } finally {
        clearTimeout(timer)
      }
    }
  })
}
