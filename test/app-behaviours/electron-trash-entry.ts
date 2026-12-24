// The main process of the Electron app e2e-app-electron-trash-picked.test.ts serves: it asks for a folder and moves
// what is in it to the trash, as a file manager or an editor does.

import { app, BrowserWindow, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

let picked = ''

const failure = (error: unknown): string => (error as Error).message

/** Every file under `path` of the app's own files, by its path from there, with its bytes as base64; a folder ends in `/`. */
async function tree (path: string, under = ''): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!(await fs.stat(path)).isDirectory()) return { [under]: (await fs.readFile(path)).toString('base64') }
  if (under !== '') out[`${under}/`] = ''
  for (const name of await fs.readdir(path)) Object.assign(out, await tree(join(path, name), under === '' ? name : `${under}/${name}`))
  return out
}

void app.whenReady().then(async () => {
  const main = new BrowserWindow({ width: 400, height: 300 })
  await main.loadFile('index.html')
  const button = document.createElement('button')
  button.id = 'pick'
  button.textContent = 'pick'
  button.addEventListener('click', () => { void dialog.showOpenDialog({ properties: ['openDirectory'] }).then(({ filePaths }) => { picked = filePaths[0] ?? '' }) })
  document.body.appendChild(button)
  const trash = join(app.getPath('home'), '.local/share/Trash/files')
  ;(window as unknown as { el: unknown }).el = {
    picked: () => picked,
    trash: async (path: string) => await shell.trashItem(join(picked, path)).then(() => 'moved', failure),
    remove: async (path: string) => await fs.rm(join(picked, path), { recursive: true }).then(() => 'removed', failure),
    entries: async () => await fs.readdir(trash).then((names) => names.sort(), () => []),
    copy: async (name: string) => await tree(join(trash, name))
  }
})
