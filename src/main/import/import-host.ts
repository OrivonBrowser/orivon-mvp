// The Import page's view of this machine: where other browsers keep their files, the file dialog, and the two
// stores an import writes to. The only file in this directory that imports `electron`.
import { join } from 'node:path'
import { app } from 'electron'
import { problemReportPath } from '../diagnostics/problem-hook.js'
import { commandById } from '../shortcuts/commands.js'
import { pickOpenFile } from '../shell/file-dialogs.js'
import type { ShellServices } from '../shell/shell-services.js'
import { candidateRoots } from './browser-roots.js'
import { detectSources } from './browser-profiles.js'
import { importLocation } from './import-test-seam.js'
import { nodeImportFs } from './import-fs.js'
import { clearCopies } from './sqlite-copy.js'
import { runHtmlImport, runImport } from './import-runner.js'
import type { ImportDeps } from './import-runner.js'
import type { ImportHost } from './import-domain.js'
import { MAX_IMPORT_BYTES } from './import-types.js'
import type { ImportResult, ImportSource } from './import-types.js'

export interface ImportHostServices extends Pick<ShellServices, 'bookmarks' | 'history' | 'isPrivate' | 'settings' | 'windows' | 'commands'> {}

async function detectHere (): Promise<ImportSource[]> {
  const place = importLocation({ platform: process.platform, home: app.getPath('home'), env: process.env })
  return await detectSources(nodeImportFs, candidateRoots(place.platform, place.home, place.env))
}

/** `publish` tells the page which part of an import is running. */
export function importHost (services: ImportHostServices, publish: (phase: 'bookmarks' | 'history') => void): ImportHost {
  // One browser runs per profile and nothing is imported yet: whatever is in the folder was left by a run that ended.
  const tempDir = join(app.getPath('userData'), 'import-tmp')
  const cleared = clearCopies(tempDir)
  const deps = (): ImportDeps => ({
    fs: nodeImportFs,
    bookmarks: services.bookmarks,
    history: services.history,
    now: Date.now,
    retentionDays: () => {
      const days = services.settings.get('history.retentionDays')
      return days === 'forever' ? null : Number(days)
    },
    progress: publish,
    // On the profile's own disk, never the system's temporary folder, which may be held in memory: a browser's history
    // can be hundreds of megabytes, and the copy of it lives only while it is read.
    tempDir
  })
  return {
    isPrivate: services.isPrivate,
    detect: detectHere,
    historyOn: () => services.settings.get('history.remember'),
    managerAvailable: () => commandById('bookmarks.open')?.pending !== true,
    run: async (source, what, unreadable) => { await cleared; return await runImport(source, what, { ...deps(), unreadable }) },
    runFile: async (contents, unreadable) => {
      const path = await pickOpenFile(services.windows.findOwner(contents)?.window, {
        title: 'Choose a bookmarks file',
        filters: [{ name: 'Bookmarks file', extensions: ['html', 'htm'] }]
      })
      if (path === undefined) return undefined
      // A file that is missing or too large reads as text that is no bookmarks file.
      return runHtmlImport(await nodeImportFs.readText(path, MAX_IMPORT_BYTES) ?? '', { ...deps(), unreadable })
    },
    openReport: (contents, problem) => {
      services.windows.findOwner(contents)?.tabs.openInternal('report', problemReportPath(problem))
    },
    openManager: (contents) => {
      const window = services.windows.findOwner(contents)
      if (window !== undefined) services.commands.run('bookmarks.open', window)
    }
  }
}
