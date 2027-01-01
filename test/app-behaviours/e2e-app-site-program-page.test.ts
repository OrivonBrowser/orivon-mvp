// What a page can serve a WebAssembly program of its site beyond its files: a Unix socket path, over which the program
// hands the page memory it draws in, an input device, and files fetched when the program opens them. The programs are
// small ones the Node shim carries for its own tests (src/shim/wasix/tests/fixtures of `orivon-shim`), so these rows
// prove the browser's side without building a large program.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://site-program-page-e2e.orivon.test'
const TITLE = 'site program page fixture'
const HTML = `<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body><h1>${TITLE}</h1></body></html>`
const FOLDER = '/orivon/app/later'
const PIECE = 1 << 20

interface Result { readonly output: string, readonly errors: string, readonly code: number | null, readonly seen: readonly string[] }

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

function program (name: string): Uint8Array {
  const file = fileURLToPath(new URL(`../../node_modules/orivon-shim/src/shim/wasix/tests/fixtures/${name}.generated.json`, import.meta.url))
  const built = JSON.parse(readFileSync(file, 'utf8')) as { exceptions: string }
  return new Uint8Array(inflateRawSync(Buffer.from(built.exceptions, 'base64')))
}

const PROGRAMS = { 'page-sockets': program('page-sockets'), 'page-devices': program('page-devices'), 'later-files': program('later-files') }

const small = bytesOf('a small file of the site')
const big = Uint8Array.from({ length: 3_000_000 }, (_, at) => 97 + (at % 26))
const script = bytesOf('#!/bin/sh\n')
const pieces = [0, 1, 2].map((part) => big.slice(part * PIECE, (part + 1) * PIECE))

const listed = (path: string, bytes: Uint8Array): object => ({ path: `${FOLDER}/${path}`, sha256: sha256(bytes), size: bytes.length, mtime: 1_600_000_000_000 })
const FILES = [
  { ...listed('small', small), url: '/data/small' },
  { ...listed('big', big), pieces: { size: PIECE, parts: pieces.map((piece, part) => ({ url: `/data/big-${String(part)}`, sha256: sha256(piece) })) } },
  { ...listed('sub/run', script), url: '/data/run', executable: true },
  // Served as something else: its SHA-256 differs.
  { ...listed('bad', bytesOf('good')), url: '/data/bad' }
]

const SERVED: Record<string, Uint8Array> = {
  ...Object.fromEntries(Object.entries(PROGRAMS).map(([name, bytes]) => [`/${name}.wasm`, bytes])),
  '/data/small': small,
  '/data/run': script,
  '/data/bad': bytesOf('evil'),
  ...Object.fromEntries(pieces.map((piece, part) => [`/data/big-${String(part)}`, piece]))
}

const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.site-program-page-e2e',
  name: 'site program page e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['app.js', ...Object.keys(SERVED).map((path) => path.slice(1))],
  crossOriginIsolated: true,
  capabilities: { fs: { quotaBytes: 16 * 1024 * 1024 } }
}

let app: ElectronApplication
let view: Page

async function call (name: string, ...args: unknown[]): Promise<Result> {
  return await view.evaluate(async ([member, given]) => {
    const e2e = (globalThis as unknown as { siteProgramPageE2e: Record<string, (...all: unknown[]) => unknown> }).siteProgramPageE2e
    return await e2e[member as string]!(...(given as unknown[]))
  }, [name, args] as const) as Result
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const served = await serveApp(app, ORIGIN, MANIFEST, 'fs', {
    '/index.html': bytesOf(HTML),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./site-program-page-entry.ts', import.meta.url))),
    ...SERVED
  })
  expect(served).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'siteProgramPageE2e')
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-program-page-socket] a page serves its program a Unix socket path: bytes, pipes and memory files cross both ways, the page reads what the program wrote in a memory file without a copy sent, also after the program unmapped it, and a program that writes more than the page takes is held', async () => {
  const result = await call('sockets', sha256(PROGRAMS['page-sockets']))
  expect(result.errors).toBe('')
  expect(result.code).toBe(0)
  expect(result.output).toContain('path is a socket: 1')
  expect(result.output).toContain('pipe in: from the server')
  expect(result.output).toContain('sent memfd: a keymap, sealed 1')
  expect(result.output).toContain('server counted: 1000')
  expect(result.output).toMatch(/held after \d+ KiB: EAGAIN/)
  expect(result.seen).toEqual(expect.arrayContaining([
    'grown: size 262144, at the end, views 1',
    'unmapped: through memory',
    'pipe out: from the program',
    'kept: drawn and gone'
  ]))
}, QA_TEST_TIMEOUT_MS)

it('[app:site-program-input-device] a page feeds its program an input device: listed in /dev/input as an event device and a joystick, read, rumbled, unplugged and plugged in again; what it reported before it was unplugged is still read, then ENODEV', async () => {
  const result = await call('device', sha256(PROGRAMS['page-devices']))
  expect(result.errors).toBe('')
  expect(result.code).toBe(0)
  const lines = result.output.split('\n')
  expect(lines).toEqual(expect.arrayContaining([
    '/dev/input: event0 js0', 'name 6: A pad', 'event 1 304 1', 'js 1 0 1', 'now x 32767, south held 1',
    'gone: -1 1, hangup 1', 'deleted event0', 'created event0', 'again: 1', 'event 1 305 1', 'still gone: -1 1'
  ]))
  // The release of the held button is read after the unplugging, and only then ENODEV.
  expect(result.output).toContain('event 1 304 0\nevent 0 0 0\ngone: -1 1')
  expect(result.seen).toEqual(expect.arrayContaining(['open', 'rumble 49152 16384', 'close']))
}, QA_TEST_TIMEOUT_MS)

it('[app:site-program-files-when-opened] files a start lists with their size are there from the program\'s first instruction, are fetched when it opens them, a large one piece by piece, and one whose bytes have another SHA-256 cannot be read', async () => {
  const result = await call('files', sha256(PROGRAMS['later-files']), FOLDER, FILES)
  expect(result.errors).toBe('')
  expect(result.code).toBe(0)
  const lines = result.output.split('\n')
  expect(lines).toEqual(expect.arrayContaining([
    '.: bad big small sub',
    'stat big: file 3000000 mtime 1600000000 mode 644',
    'stat sub/run: file 10 mtime 1600000000 mode 755',
    'write: Permission denied',
    'read small at 0: a small fi (10)',
    `read big at 2999990: ${new TextDecoder().decode(big.slice(2_999_990))} (10)`,
    'read bad at 0: EIO'
  ]))
  // The page's own thread asked for the program alone: the files are fetched in the program's Worker.
  expect(result.seen).toEqual([])
}, QA_TEST_TIMEOUT_MS)
