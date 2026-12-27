// What a page gets from a file or a folder dragged onto it: a file it may read and save over, and an answer at once for
// everything else, a place the browser never hands a page among it (catalogue: Files and storage).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-dropped-files.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { startAppServer, type AppServer } from './app-behaviour-support.js'

const PAGE = `<!doctype html><title>dropped files</title><body style="height: 600px"><script>
const said = []
addEventListener('dragover', (event) => { event.preventDefault() })
addEventListener('drop', (event) => {
  event.preventDefault()
  const asked = event.dataTransfer.items[0].getAsFileSystemHandle()
  asked.then(async (handle) => {
    const may = await handle.queryPermission({ mode: 'read' })
    if (handle.kind === 'directory') {
      const listed = await (async () => { for await (const name of handle.keys()) return name; return 'nothing' })().catch((error) => error.name)
      return { kind: handle.kind, may, listed }
    }
    const text = await (await handle.getFile()).text()
    const out = await handle.createWritable()
    await out.write(text + 'a line of the page')
    await out.close()
    return { kind: handle.kind, may, text }
  }).catch((error) => ({ refused: error.name })).then((answer) => { said.push(answer) })
})
</script></body>`

// Inside the repository, never the system's temporary folder: that can be under /dev/shm, a place the browser hands no page a folder of.
const ROOT = fileURLToPath(new URL('../../qa-artifacts/dropped/', import.meta.url))
let server: AppServer
let scratch: string

beforeAll(async () => {
  server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE } })
  mkdirSync(ROOT, { recursive: true })
  scratch = mkdtempSync(join(ROOT, 'files-'))
})
afterAll(async () => {
  await server.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:dropped-file-is-held-and-a-folder-is-refused-at-once] a page reads and saves over a file dropped on it, and a dropped folder or home folder is refused at once', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('dropped files', async (check) => {
      const file = join(scratch, 'note.txt')
      const folder = join(scratch, 'folder')
      writeFileSync(file, 'a line on disk, ')
      mkdirSync(folder)
      writeFileSync(join(folder, 'inside.txt'), 'inside')
      const view = await visit(app, chrome, `${server.origin}/`)
      const cdp = await view.context().newCDPSession(view)
      let drops = 0
      const drop = async (path: string): Promise<unknown> => {
        const data = { items: [], files: [path], dragOperationsMask: 1 }
        for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data })
        drops++
        const answered = await view.waitForFunction((n) => (0, eval)('said').length >= n, drops, { timeout: 10_000 }).then(() => true, () => false)
        return answered ? await view.evaluate(() => (0, eval)('said').at(-1)) : 'no answer'
      }

      const held = await drop(file)
      check('[app:dropped-file-is-held-and-a-folder-is-refused-at-once] a dropped file is read, and what the page writes is in the file itself', JSON.stringify(held) === JSON.stringify({ kind: 'file', may: 'granted', text: 'a line on disk, ' }) && readFileSync(file, 'utf8') === 'a line on disk, a line of the page', `${JSON.stringify(held)} ${readFileSync(file, 'utf8')}`)
      const refused = await drop(folder)
      check('[app:dropped-file-is-held-and-a-folder-is-refused-at-once] a dropped folder says denied and lists nothing', JSON.stringify(refused) === JSON.stringify({ kind: 'directory', may: 'denied', listed: 'NotAllowedError' }), JSON.stringify(refused))
      const home = await drop(homedir())
      check('[app:dropped-file-is-held-and-a-folder-is-refused-at-once] the home folder, which the browser never hands a page, is refused and not left waiting', JSON.stringify(home) === JSON.stringify({ refused: 'AbortError' }), JSON.stringify(home))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
