// WASIX programs spawned by a real app tab. Every program is
// wasix-programs.c, served by the app and run by the shim's WASIX host in a
// Worker, its files the app's own and its sockets the ones the app was
// granted. One launch serves every case; each app is a fixture of its own:
// `main` (isolated, with files and loopback TCP), `bare` (isolated, no
// grant) and `plain` (not cross-origin isolated).
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-programs.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { processesUnder, readProcessTable } from '../support/process-table.mjs'
import { connect, createServer, type Server } from 'node:net'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ProgramOptions, ProgramResult, WasixE2eApi } from './wasix-programs-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const built = JSON.parse(readFileSync(new URL('./wasix-programs.generated.json', import.meta.url), 'utf8')) as { main: string, fork: string }
const program = (encoded: string): Uint8Array => new Uint8Array(inflateRawSync(Buffer.from(encoded, 'base64')))

const ORIGIN = 'https://wasix-programs-e2e.orivon.test'
const BARE_ORIGIN = 'https://wasix-programs-bare-e2e.orivon.test'
const PLAIN_ORIGIN = 'https://wasix-programs-plain-e2e.orivon.test'
const LISTEN_PORT = 8931
const SERVER_PORT = 8932
const MAIN = '/bin/main.wasm'
const FORK = '/bin/fork.wasm'

function manifest (id: string, extra: Partial<Manifest>): Manifest {
  return { orivonApiVersion: 0, id: `app.orivon.wasix-${id}-e2e`, name: `wasix ${id} e2e fixture`, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'bin/main.wasm', 'bin/fork.wasm'], capabilities: {}, ...extra }
}

const html = (title: string): Uint8Array => new TextEncoder().encode(`<!doctype html><html><head><title>${title}</title><script src="/app.js"></script></head><body><h1>${title}</h1></body></html>`)

let app: ElectronApplication
let echo: Server
let files: Record<string, Uint8Array>

/** The fixture app's tab, loaded from `origin` and its page script run. */
async function open (origin: string, title: string): Promise<Page> {
  const view = await navigateToFixture(app, `${origin}/`, title) as unknown as Page
  await waitForPageGlobal(view as never, 'wasixE2e')
  return view
}

/** One call of the page's `wasixE2e`, made by the page's own script. */
async function call<K extends keyof WasixE2eApi> (view: Page, name: K, ...args: Parameters<WasixE2eApi[K]>): Promise<Awaited<ReturnType<WasixE2eApi[K]>>> {
  return await view.evaluate(async ({ name, args }: { name: string, args: unknown[] }) => await (globalThis as unknown as { wasixE2e: Record<string, (...a: unknown[]) => unknown> }).wasixE2e[name]?.(...args), { name, args }) as Awaited<ReturnType<WasixE2eApi[K]>>
}

const run = async (view: Page, path: string, args: string[], options?: ProgramOptions): Promise<ProgramResult> => await call(view, 'run', path, args, options)

/** Waits until the program named `name` has printed `text`. */
async function printed (view: Page, name: string, text: string): Promise<void> {
  const seen = await waitFor(async () => (await call(view, 'output', name)).includes(text), 20_000)
  expect(seen, `${name} printed ${JSON.stringify(await call(view, 'output', name))}, not ${JSON.stringify(text)}`).toBe(true)
}

/** The binaries of every process of the browser, to see that none but its own ever runs. */
async function browserBinaries (): Promise<{ count: number, binaries: Set<string> }> {
  const table = await readProcessTable()
  if (table === undefined) throw new Error('the processes of this system cannot be read')
  const pids = processesUnder(table, app.process().pid as number)
  return { count: pids.length, binaries: new Set(pids.flatMap((pid) => table.get(pid)?.exe ?? [])) }
}

const open1 = async (): Promise<Page> => await open(ORIGIN, 'wasix programs')
const openBare = async (): Promise<Page> => await open(BARE_ORIGIN, 'wasix bare')

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  files = {
    '/app.js': await bundleForApp(fileURLToPath(new URL('./wasix-programs-entry.ts', import.meta.url))),
    [MAIN]: program(built.main),
    [FORK]: program(built.fork)
  }
  const main = await serveApp(app, ORIGIN, manifest('programs', {
    crossOriginIsolated: true,
    capabilities: { fs: { quotaBytes: 1_048_576 }, net: { tcp: { connect: [`127.0.0.1:${LISTEN_PORT}`, `127.0.0.1:${SERVER_PORT}`], listen: { local: [String(LISTEN_PORT)] } } } }
  }), 'fs', { ...files, '/index.html': html('wasix programs') }, [], [
    { capability: 'tcp.listen.local', patterns: [String(LISTEN_PORT)] },
    { capability: 'tcp.connect', patterns: [`127.0.0.1:${LISTEN_PORT}`, `127.0.0.1:${SERVER_PORT}`] }
  ])
  expect(main).toEqual({ granted: true, registered: true })
  const bare = await serveApp(app, BARE_ORIGIN, manifest('bare', { crossOriginIsolated: true }), null, { ...files, '/index.html': html('wasix bare') })
  const plain = await serveApp(app, PLAIN_ORIGIN, manifest('plain', {}), null, { ...files, '/index.html': html('wasix plain') })
  expect([bare.registered, plain.registered]).toEqual([true, true])
  echo = createServer((connection) => { connection.once('data', (data) => { connection.end(data) }) })
  await new Promise<void>((resolve) => { echo.listen(SERVER_PORT, '127.0.0.1', resolve) })
}, 120_000)

afterAll(async () => {
  await new Promise((resolve) => { echo.close(resolve) })
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

describe('a WASIX program in an app tab', () => {
  it('[app:wasix-program-runs-in-tab] prints, takes its arguments and input, and ends with its own code', async () => {
    const view = await open(ORIGIN, 'wasix programs')
    const result = await run(view, MAIN, ['print', 'one two', 'three'], { stdin: 'from the page\n' })
    expect(result.error).toBeUndefined()
    expect(result.stdout).toBe('args [one two] [three]\nin from the page\n')
    expect(result.stderr).toBe('to stderr\n')
    expect(result.events).toEqual(['spawn', 'exit 3 null'])
  }, 60_000)

  it('[app:wasix-files-shared-with-page] writes files the page reads through fs, and reads what the page wrote', async () => {
    const view = await open1()
    await call(view, 'writeFile', 'from-page.txt', 'written by the page')
    const result = await run(view, MAIN, ['files'])
    expect(result.stdout).toBe('read written by the page\nwrite ok\n')
    expect(await call(view, 'readFile', 'from-program.txt')).toBe('written by a program')
  }, 60_000)

  it('[app:wasix-threads-share-memory] runs threads that share memory under a mutex', async () => {
    const view = await open1()
    const result = await run(view, MAIN, ['threads', '8'])
    expect([result.stdout, result.code]).toEqual(['threads 8 total 8000\n', 0])
  }, 60_000)

  it('[app:wasix-fork-exec-pipe-wait] forks, runs another program the site serves through a pipe, and waits for it', async () => {
    const view = await open1()
    const result = await run(view, FORK, ['fork'])
    expect([result.stdout, result.code]).toEqual(['child said from exec\nwaited 1 exit 0\n', 0])
  }, 60_000)

  it('[app:wasix-sockets-use-the-site-grant] serves a TCP client of the page and dials a server, under the site grant', async () => {
    const view = await open1()
    await call(view, 'start', 'server', MAIN, ['serve', String(LISTEN_PORT)])
    await printed(view, 'server', 'listening')
    expect(await call(view, 'dial', LISTEN_PORT, 'hello\n')).toBe('hello\n')
    const server = await call(view, 'result', 'server')
    expect([server.stdout, server.code]).toEqual(['listening\nserved hello\n', 0])
    const client = await run(view, MAIN, ['dial', String(SERVER_PORT)])
    expect([client.stdout, client.code]).toEqual(['got ping\n', 0])
  }, 60_000)

  it('[app:wasix-sockets-refused-without-grant] is refused with EACCES by a site with no network grant', async () => {
    const view = await openBare()
    const client = await run(view, MAIN, ['dial', String(SERVER_PORT)])
    expect([client.stdout, client.code]).toEqual(['connect Permission denied\n', 1])
    const open = await run(view, MAIN, ['serve', String(LISTEN_PORT), '0.0.0.0'])
    expect([open.stdout, open.code]).toEqual(['listen Permission denied\n', 1])
    // A loopback listener without the grant exists for the program's own family only: its forked child reaches it, and
    // while it still listens nothing outside does.
    await call(view, 'start', 'inner', FORK, ['family', String(LISTEN_PORT)], { open: true })
    await printed(view, 'inner', 'got ping\nchild ended 0\n')
    await expect(new Promise((resolve, reject) => { connect(LISTEN_PORT, '127.0.0.1', () => resolve('reached')).on('error', reject) })).rejects.toThrow('ECONNREFUSED')
    await call(view, 'write', 'inner', '\n')
    const inner = await call(view, 'result', 'inner')
    expect([inner.stdout, inner.code]).toEqual(['got ping\nchild ended 0\n', 0])
  }, 60_000)

  it('[app:wasix-kill-reaches-the-handler] hands child.kill SIGTERM to the handler the program installed', async () => {
    const view = await open1()
    await call(view, 'start', 'waiter', MAIN, ['wait'])
    await printed(view, 'waiter', 'ready')
    expect(await call(view, 'kill', 'waiter', 'SIGTERM')).toBe(true)
    const result = await call(view, 'result', 'waiter')
    expect([result.stdout.split('\n')[1], result.code, result.signal]).toEqual(['caught SIGTERM', 7, null])
  }, 60_000)

  it('[app:wasix-terminal] gives a program started with a terminal its size and its typed lines', async () => {
    const view = await open1()
    await call(view, 'start', 'terminal', MAIN, ['terminal'], { terminal: { columns: 80, rows: 24 }, open: true })
    await printed(view, 'terminal', 'tty 111 80x24')
    await call(view, 'write', 'terminal', 'typed\r')
    const result = await call(view, 'result', 'terminal')
    expect(result.stdout).toContain('line typed\r\n')
    expect(result.code).toBe(0)
  }, 60_000)

  it('[app:wasix-programs-cannot-reach-each-other] cannot see or signal a process of another program the page started', async () => {
    const view = await open1()
    await call(view, 'start', 'other', FORK, ['wait'])
    await printed(view, 'other', 'ready')
    const pid = /ready (\d+)/.exec(await call(view, 'output', 'other'))?.[1] as string
    const probe = await run(view, FORK, ['probe', pid])
    // 71 is ESRCH, no such process.
    expect(probe.stdout).toBe('exists 71\nkill 71\nothers 0\n')
    expect((await call(view, 'kill', 'other', 'SIGTERM'))).toBe(true)
    expect((await call(view, 'result', 'other')).code).toBe(7)
  }, 60_000)

  it('[app:wasix-no-file-grant-no-files] reaches no file of a site that holds no file grant', async () => {
    const view = await openBare()
    const result = await run(view, MAIN, ['touch'])
    expect(result.stdout).toBe('read No such file or directory\ncreate Permission denied\n')
  }, 60_000)

  it('[app:wasix-starts-no-os-process] starts no program of the operating system, whatever it forks and runs', async () => {
    const view = await open1()
    const before = await browserBinaries()
    // Looked at while eight forked children are alive: each ends only once the program reads the line written below.
    await call(view, 'start', 'held', FORK, ['hold', '8'], { open: true })
    await printed(view, 'held', 'held 8')
    const during = await browserBinaries()
    expect((await call(view, 'output', 'held'))).toBe('held 8\n')
    await call(view, 'write', 'held', '\n')
    expect((await call(view, 'result', 'held')).stdout).toBe('held 8\nended 8\n')
    // And after many that came and went, one of them another program.
    await call(view, 'start', 'forker', FORK, ['forks', '50'])
    expect((await call(view, 'result', 'forker', 40_000)).stdout).toBe('forked 50\n')
    expect((await run(view, FORK, ['fork'])).stdout).toBe('child said from exec\nwaited 1 exit 0\n')
    const foreign = [...during.binaries, ...(await browserBinaries()).binaries].filter((binary) => !before.binaries.has(binary))
    expect(foreign).toEqual([])
  }, 90_000)

  it('[app:wasix-needs-cross-origin-isolation] says what the manifest must declare on a site that is not isolated', async () => {
    const view = await open(PLAIN_ORIGIN, 'wasix plain')
    const result = await run(view, MAIN, ['say', 'never'])
    expect(result.stdout).toBe('')
    expect(result.error).toContain('declare "crossOriginIsolated": true')
  }, 60_000)
})
