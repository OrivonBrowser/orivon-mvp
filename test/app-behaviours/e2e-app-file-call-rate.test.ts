// What a program that works through many small files can count on, driven from a real page over the real IPC pipe:
// the calls past the rate wait for their turn and are answered. One launch.
//
// The page is a bare loopback origin made an app by the developer-only grant, so the e2e build is required:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-file-call-rate.test.ts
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

it('[app:file-calls-past-the-rate-wait] a burst of file calls past the rate is answered, not refused', async () => {
  const { app, chrome } = await launchShell({})
  try {
    await grantApp(app, server.origin, appManifest('file-call-rate', { fs: { quotaBytes: 4096 } }), [{ capability: 'fs', patterns: [] }])
    const view = await visit(app, chrome, `${server.origin}/`)
    const outcome = await pageCall(server, view, async () => {
      const fs = (window as unknown as { orivon: { fs: {
        writeFile: (path: string, data: Uint8Array) => Promise<void>
        stat: (path: string) => Promise<{ size: number }>
        readdir: (path: string) => Promise<readonly string[]>
      } } }).orivon.fs
      await fs.writeFile('d/a', new Uint8Array([1]))
      const refused: string[] = []
      let answered = 0
      let next = 0
      const started = performance.now()
      // 1,500 calls, 64 at a time: more than go through at once, and more than the calls on the shared budget ever could.
      await Promise.all(Array.from({ length: 64 }, async () => {
        while (next < 1500) {
          const call = next++
          try {
            await (call % 100 === 0 ? fs.readdir('d') : fs.stat('d/a'))
            answered += 1
          } catch (error) {
            refused.push((error as { code?: string }).code ?? String(error))
          }
        }
      }))
      return { answered, refused: refused.slice(0, 5), ms: performance.now() - started }
    })
    expect(outcome.refused).toEqual([])
    expect(outcome.answered).toBe(1500)
    // Past the first eight hundred the calls are spaced out rather than let through at once.
    expect(outcome.ms).toBeGreaterThan(300)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
