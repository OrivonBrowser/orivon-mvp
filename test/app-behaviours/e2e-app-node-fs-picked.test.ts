// Node's `fs` through the shim on a folder the person picked, on the real disk: what `fs.watch` and `watchFile` hear of
// another program and of the app, a thread and a fork that are given the path, renames under open files, and the pick
// being taken back.
//
// Where a system differs: Windows refuses to rename a folder that holds an open file, and may refuse a rename onto one.
// The event's name (`rename` or `change`) is held to Node's only where all three systems give the same.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-fs-picked.test.ts
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import type { Heard } from './node-fs-picked-run.js'

const ORIGIN = 'https://node-fs-picked-e2e.orivon.test'
const TITLE = 'node fs picked fixture'
const WINDOWS = process.platform === 'win32'

let app: ElectronApplication
let chrome: Page
let view: Page
let scratch = ''
let root = ''

const entry = async (file: string, format: 'iife' | 'esm' = 'esm'): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(file, import.meta.url)), format)

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-picked-fs-'))
  root = join(scratch, 'folder')
  mkdirSync(join(root, 'sub'), { recursive: true })
  writeFileSync(join(root, 'a.txt'), 'the file')
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app, { open: [root] })
  const shim = dirname(createRequire(import.meta.url).resolve('orivon-shim/package.json'))
  const files = {
    '/index.html': new TextEncoder().encode(`<!doctype html><title>${TITLE}</title><body><button id="pick">pick</button><button id="again">again</button><script src="/app.js"></script></body>`),
    '/app.js': await entry('./node-fs-picked-entry.ts', 'iife'),
    '/thread.js': await entry('./node-fs-picked-thread.ts'),
    '/child.js': await entry('./node-fs-picked-fork.ts'),
    '/orivon-shim-sync-agent.js': new Uint8Array(readFileSync(join(shim, 'src/shim/fs/sync-agent-worker.js')))
  }
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.node-fs-picked-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: Object.keys(files).slice(1).map((path) => path.slice(1)), crossOriginIsolated: true, capabilities: { fs: { quotaBytes: 8 * 1024 * 1024 } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
  await view.click('#pick')
  await view.waitForFunction(() => (window as unknown as { probe: { picked: () => string } }).probe.picked() !== '')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const probe = async <T = unknown>(name: string, ...args: unknown[]): Promise<T> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => unknown> }).probe[call as string]?.(...(values as unknown[])), [name, args] as const) as T

const heard = async (): Promise<Heard[]> => await probe<Heard[]>('heard')
const of = async (by: Heard['by'], name: string): Promise<string[]> => (await heard()).filter((one) => one.by === by && one.name === name).map((one) => one.event)
/** A picked folder is looked at every 2 s (another program's writes are announced by nothing), so what is heard may take that. */
const SOON = { timeout: 15_000 }
/** Longer than one look, so the watch and a 100 ms `watchFile` have said whatever they will say. */
const settle = async (): Promise<void> => { await delay(3000) }

it('[app:node-fs-picked-folder-watch] fs.watch, recursive or not, and watchFile hear what another program creates, edits, replaces and deletes in a picked folder', async () => {
  await probe('watch')
  await probe('watchFile', 'edited.txt')
  await settle()
  writeFileSync(join(root, 'edited.txt'), 'one')
  for (const by of ['watch', 'recursive'] as const) await expect.poll(async () => await of(by, 'edited.txt'), { ...SOON, message: `${by} created` }).toContain('rename')
  await expect.poll(async () => (await probe<number[]>('sizes')).at(-1), SOON).toBe(3)

  await settle()
  let before = (await heard()).length
  writeFileSync(join(root, 'edited.txt'), 'longer', { flag: 'r+' })
  await expect.poll(async () => (await heard()).slice(before).filter((one) => one.name === 'edited.txt').map((one) => one.event), SOON).toContain('change')
  await expect.poll(async () => (await probe<number[]>('sizes')).at(-1), SOON).toBe(6)

  await settle()
  before = (await heard()).length
  writeFileSync(join(scratch, 'next'), 'replaced whole')
  renameSync(join(scratch, 'next'), join(root, 'edited.txt'))
  await expect.poll(async () => (await heard()).slice(before).some((one) => one.name === 'edited.txt'), { ...SOON, message: 'replaced' }).toBe(true)
  await expect.poll(async () => (await probe<number[]>('sizes')).at(-1), SOON).toBe(14)

  await settle()
  before = (await heard()).length
  unlinkSync(join(root, 'edited.txt'))
  await expect.poll(async () => (await heard()).slice(before).filter((one) => one.name === 'edited.txt').map((one) => one.event), SOON).toContain('rename')
  await expect.poll(async () => (await probe<number[]>('sizes')).at(-1), SOON).toBe(0)

  writeFileSync(join(root, 'sub/deep.txt'), 'deep')
  await expect.poll(async () => await of('recursive', 'sub/deep.txt'), SOON).toContain('rename')
  expect(await of('watch', 'sub/deep.txt')).toEqual([])
  expect(await probe('errors')).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-picked-own-write-heard-once] the app\'s own write of a picked file is heard as often as the same write by another program', async () => {
  await settle()
  writeFileSync(join(root, 'by-another.txt'), 'the same bytes')
  await probe('write', 'by-the-app.txt', 'the same bytes')
  await settle()
  for (const by of ['watch', 'recursive'] as const) {
    const theirs = await of(by, 'by-another.txt')
    expect(theirs.length, by).toBeGreaterThan(0)
    const own = await of(by, 'by-the-app.txt')
    expect(own.length, `${by}: ${own.join()} against ${theirs.join()}`).toBeGreaterThan(0)
    expect(own.length, `${by}: ${own.join()} against ${theirs.join()}`).toBeLessThanOrEqual(theirs.length)
  }
  await probe('unwatch', 'edited.txt')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-picked-folder-in-a-thread-and-a-fork] a thread and a fork given the picked path read, write, list and watch it', async () => {
  for (const where of ['thread', 'fork'] as const) {
    const used = await probe<{ read?: string, names?: string[], failed?: string }>('use', where)
    expect(used.failed, where).toBeUndefined()
    expect(used.read, where).toBe('the file')
    expect(used.names, where).toContain(`written-by-${where}.txt`)
    expect(readFileSync(join(root, `written-by-${where}.txt`), 'utf8')).toBe(`written by the ${where}`)
    await settle()
    writeFileSync(join(root, `for-the-${where}.txt`), 'from outside')
    await expect.poll(async () => (await probe<{ heard: Heard[] }>('report', where)).heard.filter((one) => one.name === `for-the-${where}.txt`).map((one) => one.by).sort().join(), { ...SOON, message: where }).toMatch(/recursive.*watch/)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-rename-under-an-open-file] an open file goes on reading and writing after its folder is renamed or another file takes its name', async () => {
  for (const place of ['files', 'pick'] as const) {
    const seen = await probe<{ folder: Record<string, string>, file: Record<string, string> }>('renameOpen', place)
    if (!WINDOWS) {
      expect(seen.folder, place).toEqual({ rename: 'ok', read: 'held', write: 'ok', after: 'heldMORE' })
      expect(seen.file, place).toEqual({ rename: 'ok', read: 'bb', write: 'ok', again: 'zz', final: 'aaaa' })
      continue
    }
    // Windows may refuse either rename; what matters is that the open file keeps its bytes whichever it does.
    expect(['ok', 'EPERM', 'EACCES', 'EBUSY'], place).toContain(seen.folder['rename'])
    expect(seen.folder, place).toMatchObject({ read: 'held', write: 'ok', after: 'heldMORE' })
    expect(['ok', 'EPERM', 'EACCES', 'EBUSY'], place).toContain(seen.file['rename'])
    expect(seen.file, place).toMatchObject({ read: 'bb', write: 'ok', again: 'zz', final: seen.file['rename'] === 'ok' ? 'aaaa' : 'zz' })
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-picked-editor-save] an append, a save by rename and rmdirSync in a picked folder reach the disk, and a file opened to read refuses a write', async () => {
  expect(await probe('editorSave')).toEqual({ refused: 'EBADF' })
  await expect.poll(() => readdirSync(join(root, 'save')).sort(), SOON).toEqual(['doc.txt', 'log.txt'])
  expect(readFileSync(join(root, 'save/log.txt'), 'utf8')).toBe('one\ntwo\n')
  expect(readFileSync(join(root, 'save/doc.txt'), 'utf8')).toBe('saved')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-two-picks-of-one-folder] a copy of a file onto itself by the paths of two picks of one folder leaves it whole', async () => {
  await view.click('#again')
  await view.waitForFunction(() => (window as unknown as { probe: { second: () => string } }).probe.second() !== '')
  expect(await probe('copyBetweenPicks')).toBe('saved')
  expect(readFileSync(join(root, 'save/doc.txt'), 'utf8')).toBe('saved')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-fs-picked-watch-ends-when-the-pick-is-taken-back] taking the pick back in the site popup ends its watches with an error', async () => {
  await probe('watch')
  await chrome.click('#site-permissions-btn')
  const popover = (): Page | undefined => app.windows().filter((one) => one.url().includes('/site-info/') && !one.isClosed()).at(-1)
  expect(await waitFor(async () => popover() !== undefined && await popoverShown(app, 'site-info'))).toBe(true)
  const taken = (popover() as Page).locator('.section-heading:text-is("Files and folders picked") + ul li').first().locator('input, button, [role="switch"]').first()
  await taken.click()
  await expect.poll(async () => (await probe<string[]>('errors')).map((one) => one.split(':')[0]).sort(), { timeout: 20_000 }).toEqual(['recursive', 'watch'])
}, QA_TEST_TIMEOUT_MS)
