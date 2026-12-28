// Looking for a new version of the integrations a site offered follows the route the site itself takes: a site with a tunnel of its own, and any site while the whole browser is on one, the site of a
// tunnel integration among them, is read through the tunnel and never around it, and a tunnel that is down leaves the look unmade. The content store the tunnel reaches and the one a direct read reaches
// are two, with the same files, so each read is told apart by the log of the store that served it. The install is the real one, the look is the standing watch's, started through the test hook.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-update-routed.test.ts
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
import { askedForRigContent, blockReadsOf, launchPhase, profileOf, rigsEnv, startRig, tunnelNamesOf } from '../web3/app-update-support.js'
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

/** `background`: the search engine also asks to run in the background, which only the person may allow, so the new version is a question. */
const siteFiles = async (version: string, background = false): Promise<Record<string, string>> => await withDeclaredTree({
  'index.html': `<!doctype html><meta charset="utf-8"><title>Plain site</title><body>Plain site ${version}</body>`,
  '.well-known/orivon.json': JSON.stringify({
    orivonApiVersion: 0,
    id: 'plain.site.example',
    name: 'Plain site',
    version,
    entry: 'index.html',
    capabilities: {},
    integrations: [{ type: 'search', id: 'search', name: 'Plain search', url: 'https://search.example/?q=%s', ...(background ? { background: true } : {}) }]
  })
})

it('[app:integration-update-follows-the-route] the look for a new version is made through the tunnel its site is on, a tunnel integration\'s among them, and never around it', async () => {
  await runPhase('integration-update-routed', async (check) => {
    let real: Rig | undefined
    let decoy: Rig | undefined
    let app: ElectronApplication | undefined
    let tunnel: Socks5Fixture | undefined
    try {
      const sites = {
        p1: await siteFiles('1.0.0'), p2: await siteFiles('2.0.0', true),
        t1: await withDeclaredTree(sealProbeSiteFiles({ version: '1.0.0' })), t2: await withDeclaredTree(sealProbeSiteFiles({ version: '2.0.0' }))
      }
      // `real` is the store the tunnel reaches, `decoy` where every direct read lands.
      const through = real = await startRig(sites, {})
      const around = decoy = await startRig(sites, {})
      const socks = tunnel = await startSocks5Fixture({ preferAuth: true, names: tunnelNamesOf(through) })
      const proxy = `127.0.0.1:${String(socks.port)}`
      check('the two stores serve the same files', JSON.stringify(through.gateway.roots) === JSON.stringify(around.gateway.roots))
      const start = async (names: Record<string, string>, owners: Record<string, string>, reuse?: string): Promise<ElectronApplication> => {
        const launched = await launchPhase(through, { names, owners, env: rigsEnv(around), ...(reuse === undefined ? {} : { reuse }) })
        await stubNativeDialogs(launched)
        return launched
      }
      const versionOf = (userData: string, origin: string): string | undefined => siteGrants(userData, origin)[0]?.version

      // Both are added while nothing is routed, with ALICE as the publisher.
      app = await start({ [PLAIN]: 'p1', [TUNNEL]: 't1' }, { [PLAIN]: ALICE, [TUNNEL]: ALICE })
      let userData = profileOf(app)
      await call(app, 'install', `${PLAIN_ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      check('the plain site\'s integration is added', (await last(app, 'outcomes', 1)).outcome === 'installed')
      // The test build's install seam adds the tunnel integration with the same checks and the same record.
      const tunnelled = await app.evaluate(async (_electron, url) => {
        const seam = (globalThis as unknown as { __orivonDevIntegrationHosting?: { install: (url: string, ids?: string[]) => Promise<{ outcome: string }> } }).__orivonDevIntegrationHosting
        if (seam === undefined) throw new Error('the integration hosting seam is not in this build')
        return await seam.install(url as string, ['probe'])
      }, `${TUNNEL_ORIGIN}/`)
      check(`and the tunnel integration (${JSON.stringify(tunnelled)})`, tunnelled.outcome === 'installed')
      check(`both were read directly, the tunnel's store untouched (${String(blockReadsOf(around))} and ${String(blockReadsOf(through))})`, blockReadsOf(around) > 0 && blockReadsOf(through) === 0)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The plain site has a tunnel of its own, and a new version.
      routeProfile(userData, { 'network.route.proxy': proxy, 'network.route.kind': 'socks5' }, { origins: [PLAIN_ORIGIN], apart: [PLAIN_ORIGIN] })
      app = await start({ [PLAIN]: 'p2', [TUNNEL]: 't1' }, { [PLAIN]: ALICE, [TUNNEL]: ALICE }, userData)
      userData = profileOf(app)
      let direct = blockReadsOf(around)
      await call(app, 'update', PLAIN_ORIGIN)
      await answerQuestion(app, 'Update')
      const own = await last(app, 'updated', 1)
      check(`a site on a tunnel is looked at, and its new version is asked about and taken (${JSON.stringify(own)}, ${String(versionOf(userData, PLAIN_ORIGIN))})`, own.outcome === 'updated' && versionOf(userData, PLAIN_ORIGIN) === '2.0.0')
      check('the files came through the tunnel', askedForRigContent(socks, through) && blockReadsOf(through) > 0)
      check(`and none around it (${String(blockReadsOf(around) - direct)})`, blockReadsOf(around) === direct)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The whole browser is on the tunnel: a site with no entry of its own is looked at through it, a tunnel integration's among them, and a new owner is seen.
      routeProfile(userData, { 'network.tunnel.everywhere': true, 'network.route.proxy': proxy, 'network.route.kind': 'socks5' }, {})
      app = await start({ [PLAIN]: 'p2', [TUNNEL]: 't2' }, { [PLAIN]: BOB, [TUNNEL]: ALICE }, userData)
      userData = profileOf(app)
      direct = blockReadsOf(around)
      const carried = blockReadsOf(through)
      await call(app, 'update', TUNNEL_ORIGIN)
      const supplied = await last(app, 'updated', 1)
      check(`the site of a tunnel integration is looked at while the whole browser is on a tunnel (${JSON.stringify(supplied)}, ${String(versionOf(userData, TUNNEL_ORIGIN))})`, supplied.outcome === 'updated' && versionOf(userData, TUNNEL_ORIGIN) === '2.0.0')
      check('its files came through the tunnel', blockReadsOf(through) > carried)
      await call(app, 'update', PLAIN_ORIGIN)
      check('and a new owner stops the integration', (await last(app, 'updated', 2)).outcome === 'stopped' && readStoredGrants(userData).find((record) => record.declarationId === 'search')?.stopped?.reason === 'new-publisher')
      check(`with nothing read around the tunnel (${String(blockReadsOf(around) - direct)})`, blockReadsOf(around) === direct)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The tunnel is down: the look finds nothing out, and nothing goes around it.
      await socks.close()
      tunnel = undefined
      app = await start({ [PLAIN]: 'p2', [TUNNEL]: 't1' }, { [PLAIN]: BOB, [TUNNEL]: ALICE }, userData)
      userData = profileOf(app)
      direct = blockReadsOf(around)
      await call(app, 'update', TUNNEL_ORIGIN)
      const down = await last(app, 'updated', 1)
      check(`with the tunnel down no version is taken (${JSON.stringify(down)}, ${String(versionOf(userData, TUNNEL_ORIGIN))})`, down.outcome !== 'updated' && versionOf(userData, TUNNEL_ORIGIN) === '2.0.0')
      check(`and nothing is read around it (${String(blockReadsOf(around) - direct)})`, blockReadsOf(around) === direct)
      check('no question is open', await questionGone(app))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await tunnel?.close()
      await real?.close()
      await decoy?.close()
    }
  })
}, TEST_TIMEOUT_MS)
