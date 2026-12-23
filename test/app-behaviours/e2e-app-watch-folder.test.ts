// A page that watched a folder the person picked hears what another program does in it (catalogue: Files and
// storage). The OS picker's answer is replaced in main; everything after it is the real shell, preload, broker and disk.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-watch-folder.test.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer, type AppServer } from './app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

const PAGE = '<!doctype html><title>watched folder</title><body><button id="go">watch</button><script src="/app.js"></script></body>'
// A script of its own: an app page runs no inline one.
const SCRIPT = `
window.heard = {}
window.state = 'idle'
document.getElementById('go').onclick = async () => {
  const dir = await window.orivon.fs.userSelected({ directory: true })
  window.watch = await dir.watch({ recursive: true })
  window.watch.closed.then(() => { window.state = 'closed' }, (error) => { window.state = error.code })
  window.state = 'watching'
  for await (const change of window.watch.changes) window.heard[change.path] = change.kind
  window.ended = true
}
`

let server: AppServer
let scratch: string

beforeAll(async () => {
  server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE }, '/app.js': { type: 'text/javascript', body: SCRIPT } })
  scratch = mkdtempSync(join(tmpdir(), 'orivon-watched-'))
})
afterAll(async () => {
  await server.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const heard = async (view: Page, ...paths: string[]): Promise<void> => {
  await view.waitForFunction((wanted) => wanted.every((path) => path in (window as unknown as { heard: Record<string, string> }).heard), paths, { timeout: 30_000 })
}

it('[app:picked-folder-watch-hears-other-programs] a page hears what another program writes, renames and removes in a watched folder, and the watch ends when the folder goes', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('watched folder', async (check) => {
      const folder = join(scratch, 'folder')
      mkdirSync(folder)
      await grantApp(app, server.origin, appManifest('picked-folder-watch', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
      await stubNativeDialogs(app, { open: [folder] })
      const view = await visit(app, chrome, `${server.origin}/`)
      await view.click('#go')
      await view.waitForFunction(() => (window as unknown as { state: string }).state === 'watching')

      writeFileSync(join(folder, 'from-outside.txt'), 'x')
      await heard(view, 'from-outside.txt')
      mkdirSync(join(folder, 'new/deeper'), { recursive: true })
      writeFileSync(join(folder, 'new/deeper/f'), 'x')
      await heard(view, 'new', 'new/deeper/f')
      renameSync(join(folder, 'from-outside.txt'), join(folder, 'renamed.txt'))
      await heard(view, 'renamed.txt')
      check('[app:picked-folder-watch-hears-other-programs] files made, nested and renamed by another program are heard', true)

      // The system's own count, read in main: a reload has to let go of every watch the page held.
      const inotify = async (): Promise<number> => await app.evaluate(() => {
        const { readdirSync, readFileSync } = process.getBuiltinModule('node:fs')
        let count = 0
        for (const fd of readdirSync('/proc/self/fdinfo')) {
          try { count += readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8').split('\n').filter((line) => line.startsWith('inotify wd:')).length } catch {}
        }
        return count
      })
      if (process.platform === 'linux') {
        for (let i = 0; i < 60; i++) mkdirSync(join(folder, `many-${i}`))
        await heard(view, 'many-59')
        const watched = await inotify()
        await view.reload()
        await expect.poll(inotify, { timeout: 30_000 }).toBeLessThanOrEqual(watched - 60)
        check('[app:picked-folder-watch-hears-other-programs] a reload lets go of the system watches the page held', true, `${watched} before`)
        await view.click('#go')
        await view.waitForFunction(() => (window as unknown as { state: string }).state === 'watching')
      }

      rmSync(folder, { recursive: true })
      await view.waitForFunction(() => (window as unknown as { ended?: boolean, state: string }).ended === true && (window as unknown as { state: string }).state === 'closed', undefined, { timeout: 30_000 })
      const last = await view.evaluate(() => (window as unknown as { heard: Record<string, string> }).heard['.'])
      check('[app:picked-folder-watch-hears-other-programs] the folder going away is a last entry for it, then the stream and `closed` end', last === 'entry', String(last))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
