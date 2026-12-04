// Looking for a new version of the integrations a site offered pauses where the person's route requires a tunnel: a site routed
// through one is never looked at, and neither is the site of a tunnel integration while the whole browser is on a tunnel, since
// that look could run through the tunnel the integration is, or around it. A paused look asks the gateway, the verifier and the
// tunnel nothing, so a new owner of the name or a new version is not seen, and the same look made again where the route allows it
// is seen. The install is the real one, the look is the standing watch's, started through the test hook.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-update-routed-pause.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { siteGrants } from './install-seam-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { sealProbeSiteFiles } from '../apps/integrations/seal-probe/site.mjs'

const PLAIN = 'plainsite.eth'
const TUNNEL = 'tunnelsite.eth'
const PLAIN_ORIGIN = `https://${PLAIN}`
const TUNNEL_ORIGIN = `https://${TUNNEL}`
const ALICE = `0x${'a1'.repeat(20)}`
const BOB = `0x${'b2'.repeat(20)}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 400_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[] }>
  readonly updated: Array<{ outcome: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update', argument: string): Promise<void> {
  await app.evaluate((_, [method, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string)
  }, [name, argument] as const)
}

async function last<K extends 'outcomes' | 'updated'> (app: ElectronApplication, list: K, count: number): Promise<Hook[K][number]> {
  expect(await waitFor(async () => (await hookState(app))[list].length === count, 120_000)).toBe(true)
  return (await hookState(app))[list][count - 1]!
}

/** Sets what the next launch of the kept profile reads: the settings that put the browser on a tunnel and the list of origins with an entry of their own. */
function routeProfile (userData: string, settings: Record<string, unknown>, routes: Record<string, unknown>): void {
  const path = join(userData, 'settings.json')
  const kept = JSON.parse(readFileSync(path, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(path, JSON.stringify({ ...kept, values: { ...kept.values, ...settings } }))
  writeFileSync(join(userData, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, off: [], apart: [], apartDirect: [], origins: [], ...routes }))
}

const siteFiles = async (version: string, widened: boolean): Promise<Record<string, string>> => await withDeclaredTree({
  'index.html': `<!doctype html><meta charset="utf-8"><title>Plain site</title><body>Plain site ${version}</body>`,
  '.well-known/orivon.json': JSON.stringify({
    orivonApiVersion: 0,
    id: 'plain.site.example',
    name: 'Plain site',
    version,
    entry: 'index.html',
    capabilities: {},
    integrations: [{ type: 'search', id: 'search', name: 'Plain search', url: 'https://search.example/?q=%s', ...(widened ? { background: true } : {}) }]
  })
})

it('[app:integration-update-routed-pause] the look for a new version pauses for a site routed through a tunnel and for a tunnel integration while the browser is on one, and asks nothing', async () => {
  await runPhase('integration-update-routed-pause', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    let tunnel: Socks5Fixture | undefined
    try {
      tunnel = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
      const proxy = `127.0.0.1:${String(tunnel.port)}`
      rig = await startRig({ p1: await siteFiles('1.0.0', false), p2: await siteFiles('2.0.0', true), t1: await withDeclaredTree(sealProbeSiteFiles({ version: '1.0.0' })), t2: await withDeclaredTree(sealProbeSiteFiles({ version: '2.0.0' })) }, {})
      const settled = rig

      // Both are added while nothing is routed, with ALICE as the publisher.
      app = await launchPhase(settled, { names: { [PLAIN]: 'p1', [TUNNEL]: 't1' }, owners: { [PLAIN]: ALICE, [TUNNEL]: ALICE } })
      await stubNativeDialogs(app)
      let userData = profileOf(app)
      await call(app, 'install', `${PLAIN_ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      check('the plain site\'s integration is added', (await last(app, 'outcomes', 1)).outcome === 'installed')
      // This build cannot run a tunnel yet, so the real install refuses it; the test build's install seam adds it with the same checks and the same record.
      const tunnelled = await app.evaluate(async (_electron, url) => {
        const seam = (globalThis as unknown as { __orivonDevIntegrationHosting?: { install: (url: string, ids?: string[]) => Promise<{ outcome: string }> } }).__orivonDevIntegrationHosting
        if (seam === undefined) throw new Error('the integration hosting seam is not in this build')
        return await seam.install(url as string, ['probe'])
      }, `${TUNNEL_ORIGIN}/`)
      check(`and the tunnel integration (${JSON.stringify(tunnelled)})`, tunnelled.outcome === 'installed')
      const recorded = [...siteGrants(userData, PLAIN_ORIGIN), ...siteGrants(userData, TUNNEL_ORIGIN)]
      check('both name ALICE as their publisher', recorded.length === 2 && recorded.every((record) => record.publisher?.kind === 'owner' && record.publisher.owner === ALICE))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The plain site is routed through the person's tunnel; its name has changed hands and its version moved.
      routeProfile(userData, { 'network.route.proxy': proxy, 'network.route.kind': 'socks5' }, { origins: [PLAIN_ORIGIN], apart: [PLAIN_ORIGIN] })
      app = await launchPhase(settled, { names: { [PLAIN]: 'p2', [TUNNEL]: 't1' }, owners: { [PLAIN]: BOB, [TUNNEL]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      const gatewayBefore = settled.gateway.requests.length
      const tunnelBefore = tunnel.requests.length
      await call(app, 'update', PLAIN_ORIGIN)
      check('a routed site is not looked at', (await last(app, 'updated', 1)).outcome === 'paused')
      check(`and nothing was asked of the gateway or the tunnel (${JSON.stringify(settled.gateway.requests.slice(gatewayBefore))} ${JSON.stringify(tunnel.requests.slice(tunnelBefore))})`, settled.gateway.requests.length === gatewayBefore && tunnel.requests.length === tunnelBefore)
      check('so the new owner is not seen: no record waits and no question is open', readStoredGrants(userData).every((record) => record.stopped === undefined) && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The whole browser is on a tunnel, and the two sites are set to go direct: the plain one is looked at, the tunnel integration's is not.
      routeProfile(userData, { 'network.tunnel.everywhere': true, 'network.route.proxy': proxy, 'network.route.kind': 'socks5' }, { off: [PLAIN_ORIGIN, TUNNEL_ORIGIN] })
      app = await launchPhase(settled, { names: { [PLAIN]: 'p2', [TUNNEL]: 't2' }, owners: { [PLAIN]: BOB, [TUNNEL]: BOB }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      const before = settled.gateway.requests.length
      await call(app, 'update', TUNNEL_ORIGIN)
      check('the site of a tunnel integration is not looked at while the browser is on a tunnel', (await last(app, 'updated', 1)).outcome === 'paused')
      check('and nothing was asked of the gateway', settled.gateway.requests.length === before)
      check('so its integration still runs', readStoredGrants(userData).filter((record) => record.declarationId === 'probe').every((record) => record.stopped === undefined))
      await call(app, 'update', PLAIN_ORIGIN)
      const looked = await last(app, 'updated', 2)
      check(`a site that goes direct is looked at, and its new owner stops its integration (${JSON.stringify(looked)})`, looked.outcome === 'stopped' && readStoredGrants(userData).find((record) => record.declarationId === 'search')?.stopped?.reason === 'new-publisher')
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Nothing routed: the same look is made, and the tunnel integration's new owner is seen.
      routeProfile(userData, { 'network.tunnel.everywhere': false }, {})
      app = await launchPhase(settled, { names: { [PLAIN]: 'p2', [TUNNEL]: 't2' }, owners: { [PLAIN]: BOB, [TUNNEL]: BOB }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      const direct = settled.gateway.requests.length
      await call(app, 'update', TUNNEL_ORIGIN)
      check('with the route lifted the look is made', (await last(app, 'updated', 1)).outcome === 'stopped' && await questionGone(app))
      check('and the new owner is seen', readStoredGrants(userData).find((record) => record.declarationId === 'probe')?.stopped?.reason === 'new-publisher' && settled.gateway.requests.length >= direct)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await tunnel?.close()
    }
  })
}, TEST_TIMEOUT_MS)
