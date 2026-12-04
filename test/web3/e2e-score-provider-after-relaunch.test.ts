// A Web3 Score provider that is also a Web3site the person installed, at a `.eth` name. The browser keeps the version it pinned and serves it to the
// site's own pages, so what the provider says now has to be read from the name itself: after a relaunch, before any page has opened the provider's
// name, the shield of a page still names the provider as the name leads to now, never as the pinned copy has it. The provider's marks are a read about
// no page, so the second test asks for them with the whole browser on a SOCKS5 tunnel, where Orivon's own requests leave by the tunnel's own fetch.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-score-provider-after-relaunch.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Server } from 'node:http'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, navigateToFixture, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, stubNativeDialogs } from '../support/question-support.js'
import { updateApp } from '../apps/app-update/site.mjs'
import { eventually, launchPhase, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import { bucketOf, MARKS_FILE, readBarMarks, readScore, startSite } from './score-provider-support.js'
import { READER_HOST, ipfsGatewayEnv, tunnelGatewayNames } from '../support/ipfs-gateway-names.js'

const ORIGIN = 'https://scores.eth'
const SHOWN = shownOnIpfs(`${ORIGIN}/`)
const SCORED = 'sha256:' + '1a'.repeat(32)
const OLD = 'Old provider'
const NEW = 'New provider'
const DEVELOPER = { ORIVON_DEV_ORIGINS: '1' }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 200_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Judged { readonly id: string, readonly level: number, readonly names?: readonly string[] }

/** A Web3site that is an installable app and also publishes a provider's `score/` folder, which names itself `provider` and judges `judged`. */
function providerSite (version: string, build: string, provider: string, judged: readonly Judged[] = [{ id: SCORED, level: 3 }], marks?: string): Record<string, string> {
  const base = updateApp({ version, build, net: true })
  const buckets = new Map<string, unknown[]>()
  for (const { id, level, names } of judged) buckets.set(bucketOf(id), [...buckets.get(bucketOf(id)) ?? [], { id, name: 'App', evaluated: '2026-10-03', trustlessity: { level }, ...(names === undefined ? {} : { names }) }])
  const files = Object.fromEntries([...buckets].map(([bucket, entries]) => [`score/website/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'website', bucket, entries })]))
  const manifest = JSON.parse(base['.well-known/orivon.json']!) as { id: string, assets: string[] }
  manifest.id = 'eth.orivon.scores'
  manifest.assets = [...manifest.assets, 'score/provider.json', ...(marks === undefined ? [] : ['score/marks.json']), ...Object.keys(files)]
  return {
    ...base,
    '.well-known/orivon.json': JSON.stringify(manifest),
    'score/provider.json': JSON.stringify({ standard: 'orivon-web3-score/1', name: provider, bucketHexChars: 2 }),
    ...(marks === undefined ? {} : { 'score/marks.json': marks }),
    ...files
  }
}

/** The person picks the site at `ORIGIN` as the provider in the profile `profile` keeps, and `more` besides. */
function chooseProvider (profile: string, more: Record<string, unknown> = {}): void {
  const settings = join(profile, 'settings.json')
  const kept = JSON.parse(readFileSync(settings, 'utf8')) as { values: Record<string, unknown> }
  writeFileSync(settings, JSON.stringify({ ...kept, values: { ...kept.values, 'web3.scoreProvider': `${ORIGIN}/score`, ...more } }))
}

it('names a provider that is an installed Web3site as the name leads to now, after a relaunch, not as the pinned copy has it', async () => {
  await runPhase('score-provider-after-relaunch', async (check) => {
    const rig = await startRig({ a: providerSite('1.0.0', 'A', OLD), b: providerSite('1.0.1', 'B', NEW) }, {})
    const rootA = rig.gateway.roots['a']!
    let scored: { server: Server, port: number } | undefined
    try {
      // Phase 1: the first visit installs the site, and the browser pins the version the name leads to.
      let app = await launchPhase(rig, { names: { 'scores.eth': 'a' }, env: DEVELOPER })
      await stubNativeDialogs(app)
      let chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      await answerAccepting(app)
      check('the site loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, `${ORIGIN}/`), 30_000))
      check('the first visit pinned the version that names itself the old provider', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      chooseProvider(profile)

      // Phase 2: the name now leads to the new version, the pin still holds the old, and no page has opened the name.
      app = await launchPhase(rig, { names: { 'scores.eth': 'b' }, reuse: profile, env: DEVELOPER })
      await stubNativeDialogs(app)
      check('the pin still holds the old version, which the browser serves to the site\'s own pages', pinOf(app, ORIGIN)?.content?.cid === rootA)
      scored = await startSite('scored fixture', SCORED)
      await navigateToFixture(app, `http://127.0.0.1:${String(scored.port)}/`, 'scored fixture')
      chrome = findChrome(app)
      const label = async (): Promise<string> => await chrome.evaluate(() => document.querySelector('#web3-score-btn')?.getAttribute('aria-label') ?? '')
      check('the shield names a provider', await waitFor(async () => (await label()).includes('judged by'), 110_000))
      const named = await label()
      check(`the shield names the provider as the name leads to now (${named})`, named === `Website level 3 (Web2.5), judged by ${NEW} (developer mode)`)
      expect(named).toBe(`Website level 3 (Web2.5), judged by ${NEW} (developer mode)`)
      expect(pinOf(app, ORIGIN)?.content?.cid).toBe(rootA)
      await closeElectronApp(app)
    } finally {
      if (scored !== undefined) await new Promise<void>((resolve) => { scored!.server.close(() => { resolve() }) })
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

const GATEWAY = 'gw.socks.test'
const OLD_WORD = 'Old word'
const NEW_WORD = 'New word'
/** The provider's marks, which restyle the Web3 mark in `word`: its own word for the grade. */
const marksWith = (word: string): string => {
  const held = JSON.parse(MARKS_FILE) as { marks: Array<Record<string, unknown>> }
  return JSON.stringify({ ...held, marks: held.marks.map((entry) => (entry['restyles'] === 'web3' ? { ...entry, label: word } : entry)) })
}

it('draws a provider\'s marks as the name leads to now, after a relaunch with the whole browser on the tunnel, not as the pinned copy has them', async () => {
  await runPhase('score-provider-after-relaunch-tunnel', async (check) => {
    const rig = await startRig({
      a: providerSite('1.0.0', 'A', OLD, [{ id: SCORED, level: 4 }], marksWith(OLD_WORD)),
      b: providerSite('1.0.1', 'B', NEW, [{ id: SCORED, level: 4 }], marksWith(NEW_WORD))
    }, {})
    const rootA = rig.gateway.roots['a']!
    const gatewayPort = new URL(rig.gateway.url).port
    const socks = await startSocks5Fixture({ preferAuth: true, names: { ...tunnelGatewayNames(rig.gateway), [`${GATEWAY}:${gatewayPort}`]: { host: '127.0.0.1', port: Number(gatewayPort) } } })
    let scored: { server: Server, port: number } | undefined
    try {
      // Phase 1: the first visit installs the site, and the browser pins the version the name leads to, the old marks with it.
      let app: ElectronApplication = await launchPhase(rig, { names: { 'scores.eth': 'a' }, env: DEVELOPER })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      await answerAccepting(app)
      check('the site loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      check('the tab reloaded as the app and was pinned', await eventually(async () => await runsAsApp(app, `${ORIGIN}/`) && pinOf(app, ORIGIN)?.content?.cid === rootA, 40_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      // The person picks the site as the provider and puts the whole browser on a tunnel.
      chooseProvider(profile, { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true })

      // Phase 2: the name now leads to the new version, the pin still holds the old, and no page has opened the name.
      app = await launchPhase(rig, {
        names: { 'scores.eth': 'b' },
        reuse: profile,
        args: [`--host-resolver-rules=MAP ${GATEWAY} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
        env: { ...DEVELOPER, ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0', ...ipfsGatewayEnv(rig.gateway) }
      })
      await stubNativeDialogs(app)
      check('the pin still holds the old version, which the browser serves to the site\'s own pages', pinOf(app, ORIGIN)?.content?.cid === rootA)
      scored = await startSite('scored fixture', SCORED)
      await navigateToFixture(app, `http://127.0.0.1:${String(scored.port)}/`, 'scored fixture')
      const judged = await readScore(app, '4')
      const bar = await readBarMarks(app, true)
      check(`the shield names the provider as the name leads to now (${judged.label})`, judged.label.includes(`judged by ${NEW}`))
      check(`the address bar's mark wears the word the provider's marks give the grade now (${bar.graded.text})`, bar.graded.look === 'web3' && bar.graded.text === NEW_WORD)
      check('the browser is on the tunnel: the gateway was asked through it', socks.requests.some((request) => request.destination === READER_HOST))
      expect(judged.label).toContain(`judged by ${NEW}`)
      expect(bar.graded.text).toBe(NEW_WORD)
      expect(pinOf(app, ORIGIN)?.content?.cid).toBe(rootA)
      await closeElectronApp(app)
    } finally {
      if (scored !== undefined) await new Promise<void>((resolve) => { scored!.server.close(() => { resolve() }) })
      await socks.close()
      await rig.close()
    }
  })
}, ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 14 + APP_CLOSE_RACE_MS * 2 + 300_000)
