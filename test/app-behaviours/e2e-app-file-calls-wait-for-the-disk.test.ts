// A file call has no time limit: while the disk does not answer, the page waits, and gets the answer when it comes. The page asks
// the browser every 15 seconds whether it still has the calls that take long, so the disk stands still here for longer than two of
// those. And a call whose answer is lost on the way, which nobody will ever answer, fails instead of holding the page for good.
//
// The disk is held in the main process, by the one function every call that opens a file goes through.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-file-calls-wait-for-the-disk.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'

/** Longer than two questions of the page about a call it waits for, 15 seconds apart. */
const HELD_MS = 40_000

let app: ElectronApplication
let server: AppServer
let view: Page

interface PageFs { fs: { readFile: (path: string) => Promise<Uint8Array>, writeFile: (path: string, data: Uint8Array) => Promise<void>, stat: (path: string) => Promise<{ size: number }> } }

beforeAll(async () => {
  server = await startAppServer()
  const launched = await launchShell({})
  app = launched.app
  await grantApp(app, server.origin, appManifest('file-wait', { fs: { quotaBytes: 1024 * 1024 } }), [{ capability: 'fs', patterns: [] }])
  view = await visit(app, launched.chrome, `${server.origin}/`)
  await pageCall(server, view, async () => { await (window as unknown as { orivon: PageFs }).orivon.fs.writeFile('a', new Uint8Array([1, 2, 3])) })
}, 120_000)

afterAll(async () => {
  await closeElectron(app)
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Outcome { readonly said: string, readonly ms: number }

/** What the page's calls came to, and how long each took. Asked for again and again, since one question to a page is not left open that long. */
async function outcome (): Promise<Outcome[]> {
  let calls: Outcome[] | undefined
  await expect.poll(async () => { calls = await pageCall(server, view, async () => (window as unknown as { came?: Outcome[] }).came); return calls !== undefined }, { timeout: 60_000 }).toBe(true)
  return calls ?? []
}

it('[app:file-calls-wait-for-the-disk] a read and a write are answered when the disk is, though that takes most of a minute', async () => {
  await app.evaluate((_electron, ms) => {
    const { promises } = process.getBuiltinModule('node:fs')
    const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
    const { open } = promises
    const until = Date.now() + ms
    promises.open = async (...args) => { await new Promise((resolve) => { setTimeout(resolve, Math.max(0, until - Date.now())) }); return await open(...args) }
    syncBuiltinESMExports()
    setTimeout(() => { promises.open = open; syncBuiltinESMExports() }, ms)
    // What the browser remembers of a call it is carrying out outlasts a collection.
    const { setFlagsFromString } = process.getBuiltinModule('node:v8')
    setFlagsFromString('--expose-gc')
    const collect = process.getBuiltinModule('node:vm').runInNewContext('gc') as () => void
    setTimeout(collect, 5_000)
  }, HELD_MS)
  await pageCall(server, view, async () => {
    const { fs } = (window as unknown as { orivon: PageFs }).orivon
    const timed = async (call: Promise<unknown>): Promise<Outcome> => {
      const from = performance.now()
      const said = await call.then((value) => value instanceof Uint8Array ? [...value].join() : 'done', (error: { code?: string }) => `failed: ${String(error.code)}`)
      return { said, ms: performance.now() - from }
    }
    delete (window as unknown as { came?: Outcome[] }).came
    void Promise.all([timed(fs.readFile('a')), timed(fs.writeFile('b', new Uint8Array([9])))]).then((came) => { (window as unknown as { came?: Outcome[] }).came = came })
  })
  const calls = await outcome()
  expect(calls.map((call) => call.said)).toEqual(['1,2,3', 'done'])
  for (const call of calls) expect(call.ms, 'the disk was held').toBeGreaterThan(HELD_MS - 5_000)
  expect(await pageCall(server, view, async () => [...await (window as unknown as { orivon: PageFs }).orivon.fs.readFile('b')])).toEqual([9])
}, 120_000)

it('[app:file-call-whose-answer-is-lost-fails] a call whose answer never comes fails `internal`, and the calls beside it are untouched', async () => {
  await app.evaluate(({ ipcMain }) => {
    // The request is carried out and its answer thrown away, once.
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: { method: string }) => Promise<unknown>> })._invokeHandlers
    const real = handlers.get('orivon:control')
    if (real === undefined) throw new Error('the control channel has no handler')
    let lost = false
    handlers.set('orivon:control', async (event, request) => {
      const answer = await real(event, request)
      if (lost || request.method !== 'fs.stat') return answer
      lost = true
      // Kept, or Electron would say that the reply was never sent once the promise is collected.
      return await new Promise((resolve) => { (globalThis as { kept?: unknown }).kept = resolve })
    })
  })
  await pageCall(server, view, async () => {
    const { fs } = (window as unknown as { orivon: PageFs }).orivon
    const timed = async (call: Promise<unknown>): Promise<Outcome> => {
      const from = performance.now()
      const said = await call.then(() => 'done', (error: { code?: string }) => `failed: ${String(error.code)}`)
      return { said, ms: performance.now() - from }
    }
    delete (window as unknown as { came?: Outcome[] }).came
    void Promise.all([timed(fs.stat('a')), timed(fs.stat('a'))]).then((came) => { (window as unknown as { came?: Outcome[] }).came = came })
  })
  const calls = await outcome()
  expect(calls.map((call) => call.said)).toEqual(['failed: internal', 'done'])
  expect(calls[0]?.ms).toBeLessThan(35_000)
}, 120_000)
