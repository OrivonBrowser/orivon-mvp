// What a program that makes a great many file calls can count on, driven from a real page over the real IPC pipe: none
// is refused for being too many or too soon, however many are in flight, whether it names a path, works on an open
// handle or blocks the page. Large writes a page waits for without giving a turn arrive. And what a page that left was still waiting to open is not opened. One launch.
//
// The page is a bare loopback origin made an app by the developer-only grant, so the e2e build is required:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-file-calls-have-no-rate.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

let server: AppServer

beforeAll(async () => { server = await startAppServer() })
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:file-calls-have-no-rate] thousands of file calls, hundreds in flight, are all answered', async () => {
  const { app, chrome } = await launchShell({})
  try {
    await grantApp(app, server.origin, appManifest('file-call-rate', { fs: { quotaBytes: 20 * 1024 * 1024 } }), [{ capability: 'fs', patterns: [] }])
    const view = await visit(app, chrome, `${server.origin}/`)
    const outcome = await pageCall(server, view, async () => {
      const fs = (window as unknown as { orivon: { fs: {
        writeFile: (path: string, data: Uint8Array) => Promise<void>
        stat: (path: string) => Promise<{ size: number }>
        readdir: (path: string) => Promise<readonly string[]>
        readFileSync: (path: string) => Uint8Array
        open: (path: string, flags: string) => Promise<{ write: (opts: { position: number, data: Uint8Array }) => Promise<number>, close: () => Promise<void> }>
      } } }).orivon.fs
      await fs.writeFile('d/a', new Uint8Array([1]))
      const refused: string[] = []
      let answered = 0
      const count = async (call: () => unknown): Promise<void> => {
        try {
          await call()
          answered += 1
        } catch (error) {
          refused.push((error as { code?: string }).code ?? String(error))
        }
      }
      // 5,000 calls, 600 at a time: far past any burst, and more in flight than run at once, so some wait in line.
      let next = 0
      await Promise.all(Array.from({ length: 600 }, async () => {
        while (next < 5000) {
          const call = next++
          await count(async () => await (call % 100 === 0 ? fs.readdir('d') : fs.stat('d/a')))
        }
      }))
      const file = await fs.open('d/h', 'w')
      await Promise.all(Array.from({ length: 1000 }, async (_, at) => { await count(async () => await file.write({ position: at, data: new Uint8Array([2]) })) }))
      await file.close()
      for (let i = 0; i < 2000; i++) await count(() => fs.readFileSync('d/a'))
      return { answered, refused: refused.slice(0, 5) }
    })
    expect(outcome.refused).toEqual([])
    expect(outcome.answered).toBe(8000)

    // The browser takes a synchronous call only from who waited for the answer before it: a document made anew, or come
    // back to, has not, and is served all the same.
    const readNow = async (): Promise<number> => await pageCall(server, view, async () =>
      (window as unknown as { orivon: { fs: { readFileSync: (path: string) => Uint8Array } } }).orivon.fs.readFileSync('d/a').length)
    await view.reload()
    expect(await readNow(), 'after a reload').toBe(1)
    await view.goto(`${server.origin}/?elsewhere`)
    expect(await readNow(), 'on another page of the site').toBe(1)
    await view.goBack()
    expect(await readNow(), 'on the page come back to').toBe(1)

    // A page that writes several large files and waits for them without returning to its event loop, as a synchronous
    // write past the blocking channel's size does: every one is sent as it was asked, so every one arrives.
    const arrived = await pageCall(server, view, async () => {
      const fs = (window as unknown as { orivon: { fs: {
        writeFile: (path: string, data: Uint8Array) => Promise<void>
        readFileSync: (path: string) => Uint8Array
      } } }).orivon.fs
      const size = 1024 * 1024
      const writes = [1, 2, 3, 4, 5, 6].map(async (n) => await fs.writeFile(`d/large${n}`, new Uint8Array(size).fill(n)))
      const seen = new Set<number>()
      const until = performance.now() + 10_000
      while (seen.size < writes.length && performance.now() < until) {
        for (let n = 1; n <= writes.length; n++) {
          try {
            const data = fs.readFileSync(`d/large${n}`)
            if (data.length === size && data[size - 1] === n) seen.add(n)
          } catch { /* not there yet */ }
        }
      }
      await Promise.all(writes)
      return seen.size
    })
    expect(arrived, 'files seen while the page stood still').toBe(6)

    // A page that leaves while its opens wait in line: its files are closed once, as it goes, so none may be opened after that.
    await pageCall(server, view, async () => {
      const fs = (window as unknown as { orivon: { fs: { open: (path: string, flags: string) => Promise<unknown> } } }).orivon.fs
      // Started after this call has answered, which the page leaving would end.
      setTimeout(() => {
        for (let i = 0; i < 1_800; i++) void fs.open('d/a', 'r').catch(() => {})
        setTimeout(() => { location.href = 'about:blank' }, 100)
      }, 500)
      return true
    })
    await expect.poll(() => view.url(), { timeout: 10_000 }).toBe('about:blank')
    // Long enough for every open still in line to have had its turn.
    await new Promise<void>((resolve) => { setTimeout(resolve, 1_500) })
    if (process.platform === 'linux') {
      const held = await app.evaluate(() => {
        const { readdirSync, readlinkSync } = process.getBuiltinModule('node:fs')
        return readdirSync('/proc/self/fd').filter((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`).endsWith('/d/a') } catch { return false } }).length
      })
      expect(held).toBe(0)
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
