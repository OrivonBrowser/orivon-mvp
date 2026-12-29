// The page of e2e-app-node-fs-picked.test.ts: it asks for a folder, then does there what an editor or a file manager
// does, itself or through a thread and a fork that are given the path.

import { fork, type ChildProcess } from 'child_process'
import { dialog } from 'electron'
import * as fs from 'fs'
import { Worker } from 'worker_threads'
import { copyBetweenPicks, editorSave, errors, heard, renameOpen, unwatch, watch } from './node-fs-picked-run.js'

let picked = ''
let second = ''
const stats: number[] = []
const others: Partial<Record<'thread' | 'fork', Worker | ChildProcess>> = {}

document.getElementById('pick')?.addEventListener('click', () => { void dialog.showOpenDialog({ properties: ['openDirectory'] }).then(({ filePaths }) => { picked = filePaths[0] ?? '' }) })
document.getElementById('again')?.addEventListener('click', () => { void dialog.showOpenDialog({ properties: ['openDirectory'] }).then(({ filePaths }) => { second = filePaths[0] ?? '' }) })

const ask = async (where: 'thread' | 'fork', message: { root?: string }): Promise<unknown> => await new Promise((resolve, reject) => {
  const other = others[where] ??= where === 'thread' ? new Worker('/thread.js') : fork('/child.js')
  other.once('message', resolve)
  other.once('error', reject)
  if (where === 'thread') (other as Worker).postMessage(message)
  else (other as ChildProcess).send(message)
})

;(window as unknown as { probe: unknown }).probe = {
  picked: () => picked,
  editorSave: async () => await editorSave(`${picked}/save`),
  second: () => second,
  copyBetweenPicks: async () => await copyBetweenPicks(picked, second),
  watch: () => { watch(picked) },
  watchFile: (name: string) => { fs.watchFile(`${picked}/${name}`, { interval: 100 }, (now) => { stats.push(now.size) }) },
  unwatch: (name: string) => { unwatch(); fs.unwatchFile(`${picked}/${name}`); stats.length = 0 },
  heard: () => heard,
  errors: () => errors,
  sizes: () => stats,
  write: async (name: string, data: string) => { await fs.promises.writeFile(`${picked}/${name}`, data) },
  use: async (where: 'thread' | 'fork') => await ask(where, { root: picked }),
  report: async (where: 'thread' | 'fork') => await ask(where, {}),
  renameOpen: async (place: 'files' | 'pick') => await renameOpen(place === 'files' ? 'rename-open' : `${picked}/rename-open`)
}
