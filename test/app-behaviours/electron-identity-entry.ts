// The main process of the Electron app e2e-app-electron-identity.test.ts serves: which version it is told it has, and what of
// `electron` it is given.

import * as named from 'electron'
import { app, BrowserWindow } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

const PAGE_ONLY = ['contextBridge', 'ipcRenderer', 'webFrame', 'webUtils'] as const

void app.whenReady().then(async () => { await new BrowserWindow({ width: 200, height: 100 }).loadFile('index.html') })

;(window as unknown as { el: unknown }).el = {
  version: async () => { await app.whenReady(); return app.getVersion() },
  /** Puts a package.json where the app is installed, as a build that packs the app's files does. */
  packed: async (version: string) => {
    await fs.mkdir(app.getAppPath(), { recursive: true })
    await fs.writeFile(join(app.getAppPath(), 'package.json'), JSON.stringify({ name: 'identity', version }))
  },
  given: () => {
    const required = require('electron') as Record<string, unknown>
    const imported = named as unknown as Record<string, unknown>
    return {
      pageOnly: PAGE_ONLY.filter((name) => required[name] !== undefined || imported[name] !== undefined || name in required),
      main: typeof (required['ipcMain'] as { handle?: unknown }).handle, same: required['app'] === app && required === require('electron/main')
    }
  }
}
