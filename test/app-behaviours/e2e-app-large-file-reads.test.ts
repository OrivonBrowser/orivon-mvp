// How much of a file one call hands an app: the browser's process holds all of it at once. The file is sparse, made by
// `truncate`, so that no run writes half a gigabyte. The page is a loopback origin made an app by the developer-only
// grant, so the e2e build is required (node scripts/build/build-e2e.mjs).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { LIMITS } from '../../src/contracts/index.js'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

let server: AppServer
beforeAll(async () => { server = await startAppServer() })
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:fs-one-read-is-bounded] a long read is answered short, and a file too large to read whole is refused', async () => {
  const { app, chrome } = await launchShell({})
  try {
    await grantApp(app, server.origin, appManifest('large-reads', { fs: {} }), [{ capability: 'fs', patterns: [] }])
    const view = await visit(app, chrome, `${server.origin}/`)
    const outcome = await pageCall(server, view, async (sizes: { read: number, whole: number }) => {
      const orivon = (window as unknown as { orivon: {
        fs: {
          readFile: (p: string) => Promise<Uint8Array>
          open: (p: string, flags: string) => Promise<{ read: (o: { position: number, length: number }) => Promise<Uint8Array>, truncate: (length: number) => Promise<void>, close: () => Promise<void> }>
        }
      } }).orivon
      const file = await orivon.fs.open('large.bin', 'w+')
      await file.truncate(sizes.whole + 1)
      const first = (await file.read({ position: 0, length: sizes.read * 2 })).byteLength
      const rest = (await file.read({ position: sizes.whole - 9, length: sizes.read })).byteLength
      await file.close()
      const whole = await orivon.fs.readFile('large.bin').then(() => 'read', (error: unknown) => (error as { code?: string }).code ?? 'failed')
      return { first, rest, whole }
    }, { read: LIMITS.fileReadBytes, whole: LIMITS.wholeFileReadBytes })

    expect(outcome).toEqual({ first: LIMITS.fileReadBytes, rest: 10, whole: 'limit' })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
