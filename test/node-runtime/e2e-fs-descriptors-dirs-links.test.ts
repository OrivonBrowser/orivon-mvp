// Four `fs` behaviours a Node program counts on in an app's files, from a bundled page: `fs.writev` on a descriptor and
// `FileHandle#writev`, `fs.opendir` and the `fs.Dir` it returns, `fs.closeSync` of a descriptor from `fs.open`, and
// symbolic links made with `fs.symlink` and read back with `readlink`, `lstat`, a read through the link and a listing with
// file types. One launch runs every case; each behaviour has its own test, so a failure names the row.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-fs-descriptors-dirs-links.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { FsDescriptorsDirsLinksResults } from './fs-descriptors-dirs-links-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://fs-descriptors-dirs-links-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.fs-descriptors-dirs-links-e2e',
  name: 'fs descriptors, folders and links e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['app.js'],
  capabilities: { fs: { quotaBytes: 65_536 } }
}

let app: ElectronApplication | undefined
let results: FsDescriptorsDirsLinksResults
let detail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const html = '<!doctype html><html><head><title>fs descriptors fixture</title><script src="/app.js"></script></head><body><h1>fs descriptors fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, 'fs', {
    '/index.html': new TextEncoder().encode(html),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./fs-descriptors-dirs-links-entry.ts', import.meta.url)))
  })
  expect(served, 'the fixture is granted fs and registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'fs descriptors fixture')
  await waitForPageGlobal(view, 'fsDescriptorsDirsLinksE2e')
  results = await evaluateRetrying(view, async () => await (globalThis as unknown as { fsDescriptorsDirsLinksE2e: { run: () => Promise<FsDescriptorsDirsLinksResults> } }).fsDescriptorsDirsLinksE2e.run(), 120_000)
  detail = JSON.stringify(results)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const written = (bytesWritten: number): { bytesWritten: number, sameBuffers: boolean } => ({ bytesWritten, sameBuffers: true })
/** The folder this run worked in, which the paths a call reports carry. */
const rootOf = (): string => {
  expect(results.root, detail).toMatch(/^run-/)
  return results.root as string
}

it('[app:node-fs-writev] fs.writev on a descriptor from fs.open and FileHandle#writev write the views in order, each view as its own bytes, at the cursor (which they move) or at a position (which leaves it), and report bytesWritten and the buffers they were given', () => {
  expect(results.error, detail).toBeUndefined()
  // 'ab' and 'cde', then 'f' at the cursor; 'XYZ' at position 1 leaves the cursor at 6, where 'g' goes. Then a Uint16Array of two
  // elements (four bytes), a subarray of '0123456789' from 3 to 6 and a DataView of it from 8 to 10: not their buffers, not their elements.
  expect(results.writev?.descriptor).toEqual({
    cursor: written(5),
    continued: written(1),
    positional: written(3),
    cursorAfterPositional: written(1),
    file: 'aXYZefg',
    views: written(9),
    viewsFile: 'AABB34589'
  })
  // '12345' at the cursor; 'X' at position 1 leaves the cursor at 5, where 'Z' goes (a positional write that moved it would put 'Z' at 2).
  expect(results.writev?.handle).toEqual({ cursor: written(5), positional: written(1), cursorAfterPositional: written(1), file: '1X345Z' })
})

it('[app:node-fs-opendir-for-await] fs.opendir and fs.promises.opendir return an fs.Dir that for await walks entry by entry and closes at the end, and a path that is not there fails ENOENT', () => {
  expect(results.error, detail).toBeUndefined()
  const entries = [{ name: 'a.txt', file: true, directory: false }, { name: 'b.txt', file: true, directory: false }, { name: 'sub', file: false, directory: true }]
  expect(results.opendir?.promise).toEqual({ isDir: true, path: `${rootOf()}/listed`, entries, readAfterEnd: 'ERR_DIR_CLOSED', closeAfterEnd: 'ERR_DIR_CLOSED' })
  expect(results.opendir?.callback).toEqual({ isDir: true, entries })
  expect(results.opendir?.missing).toEqual({ promise: 'ENOENT', callback: 'ENOENT' })
})

it('[app:node-fs-close-sync-of-an-open-descriptor] fs.closeSync of a descriptor from fs.open returns at once, lets a write already started finish, makes later calls on it EBADF and leaves what was written on disk', () => {
  expect(results.error, detail).toBeUndefined()
  expect(results.closeSync).toEqual({ returned: 'undefined', pendingWrite: 'no error', writeAfter: 'EBADF', closeAfter: 'EBADF', file: 'written before the close' })
})

it('[app:node-fs-symlink-readlink-lstat] fs.symlink makes a link that readlink, lstat, a read through it and a listing with file types all see, and one that leaves the app\'s files is not followed out', () => {
  expect(results.error, detail).toBeUndefined()
  const links = results.links
  expect(links?.made).toEqual({
    again: 'EEXIST',
    overFile: 'EEXIST',
    targets: { relative: 'target.txt', callback: 'target.txt', absolute: `/orivon/app/${rootOf()}/links/target.txt`, folder: 'folder' }
  })
  // The length of 'target.txt' is the link's size; the target is 'the target bytes', 16 of them.
  expect(links?.lstat).toEqual({ relative: { link: true, file: false, size: 10 }, target: { link: false, file: true, size: 16 } })
  expect(links?.stat).toEqual({ link: false, file: true, size: 16 })
  expect(links?.reads).toEqual({ relative: 'the target bytes', callback: 'the target bytes', absolute: 'the target bytes' })
  expect(links?.folder).toEqual({ listed: ['inside.txt'], writtenThrough: 'in the folder' })
  const link = { link: true, file: false, directory: false }
  expect(links?.listing).toEqual({
    'absolute.txt': link,
    'callback.txt': link,
    folder: { link: false, file: false, directory: true },
    'folder-link': link,
    'relative.txt': link,
    'target.txt': { link: false, file: true, directory: false }
  })
  // Each is a link to the real /etc/hostname, which Node reads, or to a folder above the app's files; every one is made, and every read of one is refused.
  expect(links?.outside).toEqual({
    absolute: { made: '/etc/hostname', read: 'EACCES' },
    relative: { made: '../../../../etc/hostname', read: 'EACCES' },
    tooDeep: { made: '../../../../../../../../etc/hostname', read: 'EACCES' },
    // `parent` names the run's own folder, so a file under it reads; a `..` after it is that folder's parent, and three of them leave the files.
    parent: { inside: 'the target bytes', climbed: 'EACCES' }
  })
})
