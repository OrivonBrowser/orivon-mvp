// `orivon.site` is the object `orivon.app` is, under the name of the Web3site it describes. A page reads both names in
// the real shell: the loopback origin is registered as an app through the developer-only grant, and the page's own
// script compares the two objects and calls the same members through each.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-site-alias.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

let app: ElectronApplication
let chrome: Page
let server: AppServer

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  server = await startAppServer()
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-is-the-app-object] orivon.site is the very object orivon.app is, frozen, and its members answer as the orivon.app names do', async () => {
  const manifest = appManifest('site-alias', { net: { tcp: { connect: ['127.0.0.1:1'] } } })
  await grantApp(app, server.origin, manifest, [{ capability: 'tcp.connect', patterns: ['127.0.0.1:1'] }])
  const view = await visit(app, chrome, `${server.origin}/`)

  const shape = await pageCall(server, view, () => {
    const o = (window as unknown as { orivon: { app: Record<string, unknown>, site: Record<string, unknown> } }).orivon
    return { same: o.site === o.app, frozen: Object.isFrozen(o.site), members: Object.keys(o.site).sort(), appMembers: Object.keys(o.app).sort() }
  })
  expect(shape.same).toBe(true)
  expect(shape.frozen).toBe(true)
  expect(shape.members).toEqual(['clientId', 'grants', 'isSchemeHandler', 'manifest', 'onOpenUrl', 'openDevTools', 'requestGrant', 'requestSchemeHandler', 'setProgress', 'telemetryNotice', 'undeclaredResources'])
  expect(shape.appMembers).toEqual(shape.members)

  const read = async (): Promise<{ viaSite: unknown, viaApp: unknown, siteId: unknown, appId: unknown }> => await pageCall(server, view, async () => {
    const o = (window as unknown as { orivon: { app: { grants: () => Promise<unknown>, manifest: () => Promise<{ id: string }> }, site: { grants: () => Promise<unknown>, manifest: () => Promise<{ id: string }> } } }).orivon
    return { viaSite: await o.site.grants(), viaApp: await o.app.grants(), siteId: (await o.site.manifest()).id, appId: (await o.app.manifest()).id }
  })
  const before = await read()
  expect(before.viaSite).toEqual(before.viaApp)
  expect(before.siteId).toBe(manifest.id)
  expect(before.siteId).toBe(before.appId)

  await grantApp(app, server.origin, manifest, [{ capability: 'tcp.connect', patterns: ['127.0.0.1:2'] }])
  const after = await read()
  expect(after.viaSite).toEqual(after.viaApp)
  expect(after.viaSite).not.toEqual(before.viaSite)
}, QA_TEST_TIMEOUT_MS)
