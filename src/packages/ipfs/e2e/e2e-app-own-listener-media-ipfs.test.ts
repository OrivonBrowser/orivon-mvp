// An app that holds a `tcp.listen` grant plays media and shows images from the loopback port its own listener holds, and from no other (ADR-0069), when it
// was opened from an `ipfs://` address, installed after the person allowed it, and then runs from its cache at its `<cid>.ipfs.orivon` origin. The page runs
// `http.createServer` through the shim and points an `<audio>` and an `<img>` at it; the same elements also point at a loopback server the test runs outside
// the page.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-app-own-listener-media-ipfs.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { appManifest } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { GIF, silentWav } from '../../../../test/app-behaviours/own-listener-media-bytes.js'
import type { OwnListenerMediaResult } from '../../../../test/app-behaviours/own-listener-media-entry.js'
import { closeElectronApp, clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { answerAccepting, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { findChrome, tabViews, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bundleForApp } from '../../../../test/node-runtime/pinned-app.js'

let outside: Server
let outsidePort = 0
let outsideHits = 0

/** A port the page will listen on, found free now; the grant names it. */
async function freePort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

beforeAll(async () => {
  outside = createServer((req, res) => {
    outsideHits += 1
    const wav = req.url?.startsWith('/a.wav') === true
    res.writeHead(200, { 'content-type': wav ? 'audio/wav' : 'image/gif', 'cache-control': 'no-store' })
    res.end(wav ? silentWav() : GIF)
  })
  await new Promise<void>((resolve) => { outside.listen(0, '127.0.0.1', resolve) })
  outsidePort = (outside.address() as AddressInfo).port
})
afterAll(async () => {
  outside.closeAllConnections()
  await new Promise<void>((resolve) => { outside.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const EVERY_SPELLING = { '127.0.0.1': 'loaded', localhost: 'loaded' }
const NO_SPELLING = { '127.0.0.1': 'error', localhost: 'error' }

it('[app:page-media-from-own-listener] an app opened from an ipfs:// address, installed and then run from its cache, plays from its own listener and from no other', async () => {
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('../../../../test/app-behaviours/own-listener-media-entry.ts', import.meta.url))))
  const port = await freePort()
  const manifest = {
    ...appManifest('own-listener-media-ipfs', { net: { tcp: { listen: { local: [String(port)] } } } }),
    assets: ['app.js']
  }
  const gateway = await startNamedGateway({
    app: {
      'index.html': '<!doctype html><meta charset="utf-8"><title>own listener media ipfs</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body><script src="app.js"></script></body>',
      'app.js': script,
      '.well-known/orivon.json': JSON.stringify(manifest)
    }
  })
  const app = await launchElectron({
    appPath: '.',
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
    env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway)}
  })
  try {
    await stubNativeDialogs(app)
    expect(await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)).toBe(true)
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    const chrome = findChrome(app)
    const root = gateway.roots['app'] as string
    const origin = `https://${root}.ipfs.orivon`
    const hitsBefore = outsideHits
    await clickAddressBarRetrying(chrome, `ipfs://${root}/?port=${String(port)}&outside=${String(outsidePort)}`)
    // The first visit installs the app after the person allows it; the page then runs from its cache with its grants.
    await answerAccepting(app)
    let result: OwnListenerMediaResult | undefined
    expect(await waitFor(async () => {
      const view = tabViews(app, chrome).find((candidate: Page) => candidate.url().startsWith(origin))
      if (view === undefined) return false
      try {
        const seen = await view.evaluate(async () => await (globalThis as unknown as { ownListenerMediaResult?: Promise<OwnListenerMediaResult> }).ownListenerMediaResult)
        if (seen?.port === undefined) return false
        result = seen
        return true
      } catch {
        return false
      }
    }, 60_000)).toBe(true)
    expect(result, 'from an ipfs:// app').toMatchObject({
      ownAudio: EVERY_SPELLING, ownImage: EVERY_SPELLING, outsideAudio: NO_SPELLING, outsideImage: NO_SPELLING
    })
    expect(outsideHits, 'the outside server saw nothing from the ipfs:// app').toBe(hitsBefore)
  } finally {
    await closeElectronApp(app)
    await gateway.close()
  }
}, 180_000)
