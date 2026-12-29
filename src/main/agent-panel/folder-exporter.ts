// An agent's panel can save its files as a folder: this puts the pieces on the real computer. The folder comes from the browser's own
// picker, is held to the same rule as a folder an app is handed (Orivon's data, a system folder and the home folder are refused), and is
// written through ./folder-export.ts. Tied to Electron.
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { app } from 'electron'
import type { WebContents } from 'electron'
import { pickSystemDirectories } from '../../broker/capabilities/user-selected.js'
import { pickerBlockReason } from '../../broker/policy/picker-blocklist.js'
import { additionalProtectedRoots, privateSessionGuard } from '../../broker/transport/picker-guard-wiring.js'
import { pickFolder } from '../shell/file-dialogs.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { diskFs } from './folder-export-disk.js'
import { answerFolderExport, createExportTally, exportFiles } from './folder-export-channel.js'
import type { ExportCounts } from './folder-export-channel.js'
import { hiddenQuestionSpec, SAVE_THEM } from './hidden-question.js'

/** Why the picked folder may not be written into: the same rule `orivon.fs.userSelected` holds a picked folder to. */
function blockedFolder (picked: string): string | null {
  let home: string | undefined
  try {
    home = homedir()
  } catch {
    home = undefined
  }
  let real: string
  try {
    real = realpathSync(picked)
  } catch {
    return 'it could not be opened'
  }
  return pickerBlockReason(real, {
    dataRoots: [app.getPath('userData'), ...additionalProtectedRoots(app)],
    home,
    systemDirectories: pickSystemDirectories(home),
    privateSessions: privateSessionGuard()
  }, realpathSync)
}

export interface FolderExporter {
  /** Answers the panel's request to save, on the panel's own web contents, before its page loads. */
  readonly attach: (contents: WebContents, url: string, window: ShellWindow) => void
  readonly counts: () => ExportCounts
}

export function createFolderExporter (): FolderExporter {
  const tally = createExportTally()
  return {
    counts: tally.counts,
    attach: (contents, url, window) => {
      answerFolderExport(
        { ipc: contents.ipc, mainFrame: () => (contents.isDestroyed() ? null : contents.mainFrame) },
        url,
        async (request) => await exportFiles(request, {
          confirmHidden: async (paths) => {
            const tabId = window.window.isDestroyed() ? undefined : window.tabs.getState().activeTabId
            if (tabId === undefined || tabId === null) return false
            const answer = await askQuestion({ window, tabId }, hiddenQuestionSpec(paths))
            return answer.clicked === true && answer.response === SAVE_THEM
          },
          pick: async () => await pickFolder(window.window.isDestroyed() ? undefined : window.window, {
            title: 'Save the agent\'s files as a folder',
            buttonLabel: 'Save here',
            properties: ['createDirectory']
          }),
          blocked: blockedFolder,
          fs: diskFs,
          tally: tally.add
        })
      )
    }
  }
}
