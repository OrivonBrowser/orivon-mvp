// `shell.trashItem` of what is in a folder the person picked, through the shim in a real tab on the real disk: the
// original is gone only once a whole copy is in the site's trash, and nothing is ever deleted through a symbolic link.
// Making a symbolic link on Windows needs developer mode or administrator rights.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-trash-picked.test.ts
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { builtElectronApp } from './electron-app-support.js'

const ORIGIN = 'https://electron-trash-e2e.orivon.test'
const TITLE = 'electron trash fixture'
/** More than one part of the copy, which is made a mebibyte at a time. */
const BIG = randomBytes(3 * 1024 * 1024 + 5)

let app: ElectronApplication
let view: Page
let scratch = ''
let root = ''

const at = (path: string): string => join(root, path)
/** Whether anything, a link included, is at `path` of the picked folder. */
const there = (path: string): boolean => { try { lstatSync(at(path)); return true } catch { return false } }
const b64 = (content: string | Buffer): string => Buffer.from(content).toString('base64')

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-trash-'))
  root = join(scratch, 'folder')
  for (const folder of ['folder/dir/sub', 'folder/kept', 'folder/leaves', 'outside']) mkdirSync(join(scratch, folder), { recursive: true })
  writeFileSync(at('note.txt'), 'the note')
  writeFileSync(at('big.bin'), BIG)
  writeFileSync(at('keep.txt'), 'kept file')
  writeFileSync(at('kept/inside.txt'), 'kept inside')
  writeFileSync(at('dir/sub/deep.txt'), 'deep')
  writeFileSync(at('leaves/own.txt'), 'own')
  writeFileSync(join(scratch, 'outside/theirs.txt'), 'outside the pick')
  // Links that stay inside the picked folder, in the folder that is moved and beside it.
  symlinkSync('../keep.txt', at('dir/to-file'))
  symlinkSync('../../kept', at('dir/sub/to-folder'))
  symlinkSync('keep.txt', at('alone'))
  symlinkSync('kept', at('to-remove'))
  // Links that lead out of it.
  symlinkSync('../../outside', at('leaves/out'))
  symlinkSync('../outside/theirs.txt', at('out-file'))

  const launched = await launchShell()
  app = launched.app
  await stubNativeDialogs(app, { open: [root] })
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.electron-trash-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['boot.js', 'runtime.js', 'main.js'], capabilities: { fs: { quotaBytes: 32 * 1024 * 1024 } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', await builtElectronApp('electron-trash-entry.ts', TITLE))).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'el')
  await view.click('#pick')
  await view.waitForFunction(() => (window as unknown as { el: { picked: () => string } }).el.picked() !== '')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const el = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { el: Record<string, (...a: unknown[]) => unknown> }).el[call as string]?.(...(values as unknown[])), [name, args] as const)

const untouched = (): void => {
  expect(readFileSync(at('keep.txt'), 'utf8')).toBe('kept file')
  expect(readFileSync(at('kept/inside.txt'), 'utf8')).toBe('kept inside')
  expect(readdirSync(join(scratch, 'outside'))).toEqual(['theirs.txt'])
  expect(readFileSync(join(scratch, 'outside/theirs.txt'), 'utf8')).toBe('outside the pick')
}

it('[app:electron-trash-takes-a-picked-file] a file and a folder in a picked folder leave it, and a whole copy of each is in the site\'s trash', async () => {
  expect(await el('trash', 'note.txt')).toBe('moved')
  expect(await el('trash', 'big.bin')).toBe('moved')
  expect(there('note.txt') || there('big.bin')).toBe(false)
  expect(await el('copy', 'note.txt')).toEqual({ '': b64('the note') })
  expect((await el('copy', 'big.bin') as Record<string, string>)['']).toBe(b64(BIG))
  untouched()
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-trash-never-deletes-through-a-link] the links in a folder that is trashed are removed and what they point at stays; a link that leads out of the pick stops the move', async () => {
  expect(await el('trash', 'dir')).toBe('moved')
  expect(existsSync(at('dir'))).toBe(false)
  expect(await el('copy', 'dir')).toEqual({ 'sub/': '', 'sub/deep.txt': b64('deep'), 'sub/to-folder/': '', 'sub/to-folder/inside.txt': b64('kept inside'), 'to-file': b64('kept file') })
  untouched()

  expect(await el('trash', 'alone')).toBe('moved')
  expect(there('alone')).toBe(false)
  untouched()

  // `fs.rm`, which the move deletes with, takes the link and not the folder it points at.
  expect(await el('remove', 'to-remove')).toBe('removed')
  expect(there('to-remove')).toBe(false)
  untouched()

  for (const path of ['leaves', 'out-file']) {
    expect(await el('trash', path), path).toMatch(/^Failed to move item to trash: /)
    expect(there(path), path).toBe(true)
  }
  expect(readFileSync(at('leaves/own.txt'), 'utf8')).toBe('own')
  untouched()
  expect(await el('entries')).toEqual(['alone', 'big.bin', 'dir', 'note.txt'])
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-trash-empties-a-picked-folder] everything in the picked folder trashed leaves it empty, with every file whole in the site\'s trash', async () => {
  // The links that lead out of the pick stop a move, and the app is refused their removal: another program removes them.
  for (const link of ['leaves/out', 'out-file']) unlinkSync(at(link))
  for (const name of readdirSync(root)) expect(await el('trash', name), name).toBe('moved')
  expect(readdirSync(root)).toEqual([])
  expect(await el('entries')).toEqual(['alone', 'big.bin', 'dir', 'keep.txt', 'kept', 'leaves', 'note.txt'])
  expect(await el('copy', 'keep.txt')).toEqual({ '': b64('kept file') })
  expect(await el('copy', 'kept')).toEqual({ 'inside.txt': b64('kept inside') })
  expect(await el('copy', 'leaves')).toEqual({ 'own.txt': b64('own') })
  expect(await el('copy', 'note.txt')).toEqual({ '': b64('the note') })
  expect((await el('copy', 'big.bin') as Record<string, string>)['']).toBe(b64(BIG))
  expect(readFileSync(join(scratch, 'outside/theirs.txt'), 'utf8')).toBe('outside the pick')
}, QA_TEST_TIMEOUT_MS)
