// Node's `fs` through the shim over the app's files on the real disk, in the page, its synchronous calls, a
// `worker_threads` thread and a fork: a listing with kinds of a folder another program filled, what `rmdir` refuses,
// and dates and modes as the disk, a reload and a later write by another program leave them.
//
// Where a system differs: Windows has no permission bits, so no mode is read from its disk.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-fs-on-disk.test.ts
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'

const ORIGIN = 'https://node-fs-on-disk-e2e.orivon.test'
const TITLE = 'node fs on disk fixture'
const MARKER = 'marker-node-fs-on-disk'
const PLACES = [['page', 'async'], ['page', 'sync'], ['thread', 'async'], ['thread', 'sync'], ['fork', 'async'], ['fork', 'sync']] as const
const MODES = process.platform !== 'win32'

let app: ElectronApplication
let view: Page
/** The app's files folder on the disk. */
let root = ''

const entry = async (file: string, format: 'iife' | 'esm' = 'esm'): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(file, import.meta.url)), format)

function find (folder: string, name: string): string | undefined {
  for (const one of readdirSync(folder, { withFileTypes: true })) {
    if (one.name === name) return folder
    // The shim's own folders hold records by the same names.
    const found = one.isDirectory() && !one.name.startsWith('.') ? find(join(folder, one.name), name) : undefined
    if (found !== undefined) return found
  }
  return undefined
}

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  const shim = dirname(createRequire(import.meta.url).resolve('@orivon/shim/package.json'))
  const files = {
    '/index.html': new TextEncoder().encode(`<!doctype html><title>${TITLE}</title><body><script src="/app.js"></script></body>`),
    '/app.js': await entry('./node-fs-disk-entry.ts', 'iife'),
    '/thread.js': await entry('./node-fs-disk-thread.ts'),
    '/child.js': await entry('./node-fs-disk-fork.ts'),
    '/orivon-shim-sync-agent.js': new Uint8Array(readFileSync(join(shim, 'src/shim/fs/sync-agent-worker.js')))
  }
  // A thread and a fork wait on a synchronous call only in a cross-origin isolated app.
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.node-fs-on-disk-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: Object.keys(files).slice(1).map((path) => path.slice(1)), crossOriginIsolated: true, capabilities: { fs: { quotaBytes: 8 * 1024 * 1024 } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
  await probe('mark', MARKER)
  root = find(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), MARKER) ?? ''
  expect(root, 'the app\'s files are on the disk').not.toBe('')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const probe = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => unknown> }).probe[call as string]?.(...(values as unknown[])), [name, args] as const)

/** Every call the page makes of the browser from here on, by method. */
async function countCalls (): Promise<() => Promise<string[]>> {
  await app.evaluate(({ ipcMain }) => {
    const seen = globalThis as unknown as { __calls?: string[] }
    if (seen.__calls === undefined) {
      seen.__calls = []
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, envelope: { method: string }) => unknown> })._invokeHandlers
      const original = handlers.get('orivon:control')!
      handlers.set('orivon:control', (event, envelope) => { seen.__calls!.push(envelope.method); return original(event, envelope) })
      ipcMain.prependListener('orivon:control-sync', (_event, payload: { method?: string }) => { seen.__calls!.push(payload?.method ?? 'sync') })
    }
    seen.__calls.length = 0
  })
  return async () => await app.evaluate(() => [...(globalThis as unknown as { __calls: string[] }).__calls])
}

it('[app:node-fs-lists-kinds-without-a-call-per-name] readdir of the root with withFileTypes names 1,000 entries another program made, each with its kind, without a call for each', async () => {
  for (let i = 0; i < 998; i++) writeFileSync(join(root, `made-${String(i).padStart(4, '0')}`), 'x')
  mkdirSync(join(root, 'made-folder'))
  const wanted = readdirSync(root, { withFileTypes: true }).filter((one) => !one.name.startsWith('.')).map((one) => [one.name, one.isDirectory() ? 'folder' : 'file']).sort((a, b) => (a[0]! < b[0]! ? -1 : 1))
  expect(wanted.length).toBe(1000)
  for (const form of ['async', 'sync'] as const) {
    const calls = await countCalls()
    expect(await probe('list', form), form).toEqual(wanted)
    const made = await calls()
    expect(made.length, `${form}: ${made.slice(0, 8).join(' ')}`).toBeGreaterThan(0)
    expect(made.length, `${form}: ${made.slice(0, 8).join(' ')}`).toBeLessThan(10)
  }
}, QA_TEST_TIMEOUT_MS)

interface Seen { rmdir: string[], dated: { mtimeMs: number, mode: number }, early: { mtimeMs: number, mode: number }, refused: { mtimeMs: number, mode: number }, failed?: string }
const dirOf = ([where, form]: readonly [string, string]): string => `in-${where}-${form}`

it('[app:node-fs-rmdir-dates-and-modes-on-the-disk] rmdir refuses as Node does, and utimes and chmod are what a stat of the disk and the app both say, from the page, a thread and a fork', async () => {
  for (const place of PLACES) {
    const dir = dirOf(place)
    const label = place.join(' ')
    const seen = await probe('run', ...place, dir) as Seen
    expect(seen.failed, label).toBeUndefined()
    expect(seen.rmdir, label).toEqual(['ENOTEMPTY', 'ENOTDIR', 'ENOENT', 'ok'])
    expect(seen.dated.mtimeMs, label).toBe(1_100_000_000_000)
    expect(seen.early.mtimeMs, label).toBe(-86_400_000)
    const dated = statSync(join(root, dir, 'dated'))
    expect(dated.mtimeMs, label).toBe(1_100_000_000_000)
    // A mode the browser would no longer let it read or write by stays off the disk and is still the app's answer.
    expect(seen.refused.mode, label).toBe(0o444)
    if (MODES) {
      expect(seen.dated.mode, label).toBe(0o600)
      expect(dated.mode & 0o777, label).toBe(0o600)
      expect(statSync(join(root, dir, 'refused')).mode & 0o600, label).toBe(0o600)
    }
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:node-fs-dates-and-modes-after-a-reload-and-another-write] a reload keeps them, and a later write by another program gives back the disk\'s dates', async () => {
  await view.reload()
  await waitForPageGlobal(view, 'probe')
  for (const place of PLACES) {
    const dir = dirOf(place)
    const label = place.join(' ')
    const stat = async (name: string): Promise<{ mtimeMs: number, mode: number }> => await probe('stat', 'async', `${dir}/${name}`) as { mtimeMs: number, mode: number }
    expect((await stat('dated')).mtimeMs, label).toBe(1_100_000_000_000)
    expect((await stat('early')).mtimeMs, label).toBe(-86_400_000)
    expect((await stat('refused')).mode, label).toBe(0o444)
    if (MODES) expect((await stat('dated')).mode, label).toBe(0o600)
    for (const name of ['dated', 'early']) {
      writeFileSync(join(root, dir, name), 'written by another program')
      await expect.poll(async () => (await stat(name)).mtimeMs, { message: `${label} ${name}` }).toBeCloseTo(statSync(join(root, dir, name)).mtimeMs, -1)
    }
  }
}, QA_TEST_TIMEOUT_MS * 2)
