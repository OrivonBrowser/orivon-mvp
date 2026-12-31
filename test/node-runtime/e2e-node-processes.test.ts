// What a Node program counts on from running other code and keeping data, in a bundled app page of a cross-origin isolated
// app: `Atomics.wait` on the page; `child_process` with `stdio`, a shell, the sync forms in a `worker_threads` thread and
// `fork`; a `node:sqlite` database file read again after Orivon restarts; `node:test`; and `node:wasi`. The expected values
// are the answers Node 24 gives to the same code, but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-processes.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { ConsoleMessage, ElectronApplication, Page } from 'playwright'
import { echoProgram, failingProgram, trappingProgram } from 'orivon-shim/wasi/tests/support/programs.js'
import { op, wasiModule } from 'orivon-shim/wasi/tests/support/wasm-module.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
const results: Record<string, any> = {}
const report: string[] = []

const shimPackage = dirname(createRequire(import.meta.url).resolve('orivon-shim/package.json'))
const bundled = async (entry: string, format: 'iife' | 'esm' = 'iife'): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(entry, import.meta.url)), format)

/** A program that writes a file under its preopened folder and returns from `_start`. */
function writingProgram (): Uint8Array {
  const file = 'out.txt'
  const text = 'written by the program'
  return wasiModule({
    imports: ['path_open', 'fd_write', 'fd_close'],
    data: [{ offset: 200, text: file }, { offset: 300, text }],
    body: (call) => [
      op.i32(3), op.i32(0), op.i32(200), op.i32(file.length), op.i32(1 | 8), op.i64((1n << 1n) | (1n << 6n)), op.i64(0n), op.i32(0), op.i32(16), call('path_open'), op.drop,
      op.store(0, 300), op.store(4, text.length),
      op.load(16), op.i32(0), op.i32(1), op.i32(20), call('fd_write'), op.drop,
      op.load(16), call('fd_close'), op.drop
    ]
  })
}

/** `files` served as a fixture app of its own at `name`, and the page showing it once its `global` is set. */
async function openFixture (name: string, global: string, files: Record<string, Uint8Array>, heard?: string[]): Promise<Page> {
  const origin = `https://node-${name}-e2e.orivon.test`
  const title = `node ${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-${name}-e2e`,
    name: `node ${name} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: Object.keys(files).map((path) => path.slice(1)),
    crossOriginIsolated: true,
    capabilities: { fs: { quotaBytes: 8_388_608 } }
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const served = await serveApp(app as ElectronApplication, origin, manifest, 'fs', { '/index.html': new TextEncoder().encode(html), ...files })
  expect(served, `the ${name} fixture is granted fs and registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  if (heard !== undefined) view.on('console', (message: ConsoleMessage) => heard.push(message.text()))
  await waitForPageGlobal(view, global)
  return view
}

/** One step of a fixture's entry; a step that never settles fails by name instead of taking the hook's time. */
async function step (view: Page, global: string, name: string): Promise<any> {
  return await view.evaluate(async ({ global, name }: { global: string, name: string }) => {
    const target = (globalThis as unknown as Record<string, { run: (step: string) => Promise<unknown> }>)[global]
    return await Promise.race([target?.run(name), new Promise((resolve) => { setTimeout(() => { resolve({ error: `${name} did not settle` }) }, 60_000) })])
  }, { global, name })
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  let view = await openFixture('processes', 'nodeProcessesE2e', {
    '/page.js': await bundled('./node-processes-entry.ts'),
    '/thread.js': await bundled('./node-processes-thread-entry.ts', 'esm'),
    '/fork.js': await bundled('./node-processes-fork-entry.ts', 'esm'),
    '/script.js': await bundled('./node-processes-script-entry.ts', 'esm'),
    '/bin/echo.wasm': echoProgram(),
    '/bin/failing.wasm': failingProgram('the program failed\n', 3),
    // A program built for WASIX: `print` reads its input and ends with 3.
    '/bin/wasix.wasm': new Uint8Array(inflateRawSync(Buffer.from((JSON.parse(readFileSync(new URL('./wasix-programs.generated.json', import.meta.url), 'utf8')) as { main: string }).main, 'base64'))),
    // The two helpers a build writes beside a program that makes synchronous calls, and runs a child synchronously, on the page.
    '/orivon-shim-sync-agent.js': new Uint8Array(readFileSync(join(shimPackage, 'src/shim/fs/sync-agent-worker.js'))),
    '/orivon-shim-sync-run.js': await bundleForApp(join(shimPackage, 'src/shim/child-process/sync-run.ts'), 'esm')
  })
  for (const name of ['waits', 'waitsOnAWrite', 'waitsForChildren', 'sync', 'stdio', 'shell', 'forked']) results[name] = await step(view, 'nodeProcessesE2e', name)

  view = await openFixture('test-wasi', 'nodeTestWasiE2e', {
    '/page.js': await bundled('./node-test-wasi-entry.ts'),
    '/writes-file.wasm': writingProgram(),
    '/echo.wasm': echoProgram(),
    '/failing.wasm': failingProgram('the program failed\n', 3),
    '/trapping.wasm': trappingProgram()
  }, report)
  results.tests = await step(view, 'nodeTestWasiE2e', 'tests')
  for (let turn = 0; turn < 200 && !report.join('\n').includes('duration_ms'); turn++) await new Promise((resolve) => { setTimeout(resolve, 100) })
  results.ended = await step(view, 'nodeTestWasiE2e', 'exitCode')
  results.wasi = await step(view, 'nodeTestWasiE2e', 'wasi')

  const wasm = new Uint8Array(readFileSync(createRequire(import.meta.url).resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm')))
  const database = {
    '/page.js': await bundled('./node-sqlite-restart-entry.ts'),
    '/database.js': await bundled('./node-sqlite-restart-fork-entry.ts', 'esm'),
    '/sqlite3.wasm': wasm
  }
  view = await openFixture('sqlite-restart', 'nodeSqliteE2e', database)
  results.before = await step(view, 'nodeSqliteE2e', 'before')
  const profile = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  await closeElectron(app, { keepProfile: true })
  app = undefined
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], reuseProfile: profile })
  view = await openFixture('sqlite-restart', 'nodeSqliteE2e', database)
  results.after = await step(view, 'nodeSqliteE2e', 'after')
}, 600_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const detail = (name: string): string => JSON.stringify(results[name])

it('[app:node-page-atomics-wait] Atomics.wait on a page\'s main thread is woken by a worker_threads thread started in the same turn, and answers not-equal and timed-out as Node does', () => {
  expect(results.waits, detail('waits')).toEqual({ woken: 'ok', seen: 1, exitCode: 0, mismatch: 'not-equal', timedOut: 'timed-out' })
})

it('[app:node-page-atomics-wait-thread-writes-a-file] a thread the page waits on writes a file with fs.writeFileSync before it notifies, and the page reads it once awake', () => {
  expect(results.waitsOnAWrite, detail('waitsOnAWrite')).toEqual({ woken: 'ok', seen: 1, written: 'written while the page waited' })
})

it('[app:node-page-atomics-wait-thread-starts-a-child] a thread the page waits on forks a module, or starts a program, while the page waits, and wakes it with the answer', () => {
  expect(results.waitsForChildren, detail('waitsForChildren')).toEqual({ forked: { answer: 'ok', value: 42 }, program: { answer: 'ok', value: 3 } })
})

it('[app:node-child-process-sync-forms-in-a-thread] spawnSync, execFileSync and execSync in a worker_threads thread run a child and give its status, output and errors', () => {
  expect(results.sync?.error, detail('sync')).toBeUndefined()
  expect(results.sync.inThread, detail('sync')).toEqual({
    echoed: { status: 0, signal: null, stdout: 'from the thread', stderr: '' },
    script: { status: 7, signal: null, stdout: 'script sync\n', stderr: '', error: true },
    bytes: { isBuffer: true, text: 'script bytes\n', status: 0 },
    ignored: { status: 0, stdout: null, stderr: null },
    descriptor: { status: 0, stdout: null, file: 'script sync-descriptor\n' },
    missing: { status: null, code: 'ENOENT', syscall: 'spawnSync no-such-program' },
    execFile: 'script exec-file\n',
    exec: 'from execSync\n',
    execFailed: { code: null, status: 7, signal: null, stdout: 'script failed\n', message: 'Command failed: node /script.js failed 7' }
  })
})

it('[app:node-child-process-sync-forms-on-the-page] spawnSync on the page runs a child and gives its status and output', () => {
  expect(results.sync?.onPage, detail('sync')).toEqual({ status: 0, signal: null, stdout: 'from the page' })
})

it('[app:node-child-process-stdio] spawn gives the streams its stdio asks for, writes to a descriptor or a file stream, and reports the exit and the stderr of a program', () => {
  const end = { events: ['spawn', 'exit', 'close'], code: 0, signal: null }
  expect(results.stdio, detail('stdio')).toEqual({
    piped: { stdin: true, stdout: true, stderr: true, slots: 3, end, out: 'through the pipes' },
    shapes: { ignored: [true, true, true], inherited: [true, true, true], mixed: [true, false, false] },
    modeCodes: [0, 0, 0],
    mixedOut: 'script mixed\n',
    descriptor: { code: 0, file: 'script descriptor\n' },
    stream: { code: 0, file: 'script stream\n' },
    failing: { code: 3, stderr: 'the program failed\n' }
  })
})

it('[app:node-child-process-shell] exec, spawn with shell and sh -c run a line in a shell over the app\'s files, with its pipes, redirects and exit status', () => {
  expect(results.shell, detail('shell')).toEqual({
    pipeline: { code: 0, stdout: 'A\nB\nC\nstatus=0\n', stderr: '', message: null },
    redirected: 'b\na\nc\n',
    failed: { code: 3, stdout: 'out\n', stderr: 'err\n', message: 'Command failed: echo out; echo err >&2; exit 3' },
    missing: 127,
    listed: { code: 0, stdout: 'a\nz\n', stderr: '', message: null },
    script: { code: 7, stdout: 'script from-exec\n', stderr: '', message: 'Command failed: node /script.js from-exec 7' },
    asShell: { code: 0, out: '42\nhello there\n' },
    dashC: { error: null, stdout: '123' }
  })
})

it('[app:node-child-process-fork-ipc-exit-and-signals] fork runs a module of the app with its arguments and environment, passes messages both ways, and ends by its exit code, a signal or an uncaught error', () => {
  const end = (code: number | null, signal: string | null = null): unknown => ({ events: ['spawn', 'exit', 'close'], code, signal })
  expect(results.forked, detail('forked')).toEqual({
    talked: {
      hello: { args: ['ipc', 'second'], greeting: 'hi from the parent', connected: true },
      sent: true,
      echoed: { echoed: { list: [1, { a: 'b' }], when: '1970-01-01T00:00:00.000Z', not: null }, types: ['list:object', 'when:string', 'not:object'] },
      connectedBefore: true,
      connectedAfter: false,
      end: { code: 4, signal: null }
    },
    kept: { when: true, table: true },
    silent: { out: 'to stdout\n', err: 'to stderr\n', end: end(6) },
    handled: { signalled: true, killed: true, end: end(9), out: 'asked to stop\n' },
    killed: { killed: true, end: end(null, 'SIGTERM') },
    thrown: { code: 1, named: true }
  })
})

it('[app:node-sqlite-two-connections-on-one-file] a second node:sqlite connection to a file reads what is committed and is refused a write while the first holds a transaction', () => {
  expect(results.before?.error, detail('before')).toBeUndefined()
  expect(results.before.locking, detail('before')).toEqual({
    whileHeld: { sees: ['committed'], write: { code: 'ERR_SQLITE_ERROR', errcode: 5, message: 'database is locked' } },
    afterRollback: ['committed'],
    then: ['committed', 'written by the second once free']
  })
})

it('[app:node-sqlite-file-survives-a-restart] what node:sqlite committed to a file is there after Orivon restarts, and a transaction left open is not', () => {
  const { locking, ...written } = results.before ?? {}
  expect(written, detail('before')).toEqual({
    beside: { notes: ['from the first connection'], marks: ['a second file, open beside the first'] },
    seenBySecond: ['from the first connection'],
    inTransaction: ['from the first connection', 'from the second connection', 'never committed'],
    header: 'SQLite format 3',
    size: true
  })
  expect(results.after, detail('after')).toEqual({
    found: ['from the first connection', 'from the second connection'],
    check: 'ok',
    then: ['from the first connection', 'from the second connection', 'after the restart']
  })
})

it('[app:node-test-runner-in-a-page] node:test runs an app\'s suites, hooks, skips, to-dos, subtests, plans, mocks and timeouts and reports them as Node does', () => {
  const heard = report.join('\n')
  expect(results.tests?.error, detail('tests')).toBeUndefined()
  expect(results.tests, `${detail('tests')}\n${heard}`).toEqual({
    order: [
      'before',
      'beforeEach adds', 'body adds', 'afterEach adds',
      'beforeEach waits', 'body waits', 'afterEach waits',
      'beforeEach is to do', 'body to do', 'afterEach is to do',
      'beforeEach fails', 'afterEach fails',
      'after',
      'body subtest',
      'mock 8 1 [4]',
      'timer false true'
    ]
  })
  expect(results.ended, heard).toEqual({ exitCode: 1 })
  for (const line of ['✔ adds', '✔ waits', '﹣ is skipped', '✖ is to do', '✖ fails', 'one is not two', '▶ has a subtest and a plan', '✔ the subtest', '✔ records calls of a mock', '✖ runs out of time', 'test timed out after 30ms']) {
    expect(heard, line).toContain(line)
  }
  const counts = [...heard.matchAll(/ℹ (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)/g)].map((found) => `${found[1]} ${found[2]}`)
  expect(counts, heard).toEqual(['tests 9', 'suites 1', 'pass 5', 'fail 1', 'cancelled 1', 'skipped 1', 'todo 1'])
})

it('[app:node-wasi-programs] node:wasi runs a WASI program: start gives its exit number, its files and standard streams are the ones named, and a trap or a bad option fails as in Node', () => {
  expect(results.wasi, detail('wasi')).toEqual({
    imports: ['wasi_snapshot_preview1'],
    exit: { returned: 0, file: 'written by the program' },
    again: { name: 'Error', code: 'ERR_WASI_ALREADY_STARTED' },
    echoed: { returned: 0, file: 'read from standard input' },
    failed: { returned: 3, file: 'the program failed\n' },
    trapped: { name: 'RuntimeError', trap: true },
    noVersion: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE' },
    badVersion: { name: 'TypeError', code: 'ERR_INVALID_ARG_VALUE' }
  })
})
