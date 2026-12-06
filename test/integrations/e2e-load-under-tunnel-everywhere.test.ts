// A load with the whole browser on the tunnel, through the two kinds of row that answer the verifier host with a page of their own. The host asks main for the space a row's page mounts under, and main stamps it only
// for a page it has a request in flight for on the route the call travels (`main/verifier/mount-check.ts`, `loads-in-flight.ts`): the request is noted on the route of the session's front when it is stamped
// (`partition-stamp.ts`), the mount on the route of the host's listener the call arrives on, so a whole browser on a tunnel is where the two could differ and every mount would be denied.
//   - a protocol integration serves `fixproto://hello/`, the page of the name that its row answers (the protocol answerer);
//   - a name whose only record is an `ar://` transaction loads from an installed data source that runs as a page (the gather answerer), which reads its store over broker sockets
//     through the tunnel: the store is named only inside the SOCKS5 fixture, so a read that reached it was sent to the tunnel.
// Both are installed on one profile with no tunnel (their names have an owner, so the install proves who publishes the site and leaves its rows on), then loaded in a second launch of that profile with the whole browser on the tunnel. Each page loads its body, and the log, which
// orivon://report shows, notes no problem and no mount denied.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-load-under-tunnel-everywhere.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { arwSourceSiteFiles } from '../apps/integrations/arw-like-source/site.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { startArwStore } from '../support/arw-store-fixture.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { startInstall } from './install-seam-support.js'
import { shownPage } from './protocol-serving-support.js'

const SOURCE_SITE = 'arwsource.eth'
const SOURCE_ORIGIN = `https://${SOURCE_SITE}`
const SMALL_SITE = 'arwsmall.eth'
const SMALL_ID = 'B'.repeat(43)
/** The store's name: it resolves only inside the SOCKS5 fixture, which maps it to the store on loopback. */
const STORE_NAME = 'arwstore.tunnel.test'
const BODY_TITLE = 'a site read through the tunnel'
const HELLO = 'https://hello.fixproto.orivon'
const LOAD_TIMEOUT_MS = 120_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 2 * LOAD_TIMEOUT_MS + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function setSettings (profile: string, values: Record<string, unknown>): void {
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, ...values } }))
}

/** What the log of the run holds: `[problem <id>]` is the line a noted problem is written as, which is what the report's list of problems is made from. */
function logOf (profile: string): string[] {
  try {
    return readFileSync(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').split('\n')
  } catch {
    return []
  }
}

/** Adds what the site at `origin` offers the way a person does: the install runs, asks, and is answered Add to browser in the panel. */
async function addFromSite (app: ElectronApplication, origin: string, outcomes: number): Promise<void> {
  await startInstall(app, origin)
  try {
    await waitQuestion(app, 90_000)
  } catch (error) {
    throw new Error(`the install of ${origin} asked nothing (${JSON.stringify(await installedOutcomes(app))}): ${String(error)}`)
  }
  await answerQuestion(app, 'Add to browser')
  if (!await waitFor(async () => (await installedOutcomes(app)).length === outcomes, 90_000)) throw new Error(`the install of ${origin} did not end`)
  const ended = (await installedOutcomes(app))[outcomes - 1]
  if (ended?.outcome !== 'installed') throw new Error(`${origin} was not installed: ${JSON.stringify(ended)}`)
}

it('[app:load-rows-answer-under-the-whole-browser-tunnel] a protocol integration\'s page and a name read through an installed data source load their bodies with the whole browser on the tunnel, and no mount is denied', async () => {
  await runPhase('load-under-tunnel-everywhere', async (check) => {
    const store = await startArwStore({ [SMALL_ID]: { '/index.html': enc(`<!doctype html><meta charset="utf-8"><title>${BODY_TITLE}</title><body>${BODY_TITLE}</body>`) } })
    const storeAddress = `http://${STORE_NAME}:${String(store.port)}`
    const socks = await startSocks5Fixture({ preferAuth: true, names: { [`${STORE_NAME}:${String(store.port)}`]: { host: '127.0.0.1', port: store.port } } })
    const rig = await startRig({
      a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })),
      v1: await withDeclaredTree(arwSourceSiteFiles({ store: storeAddress }))
    }, {})
    try {
      // The installs read both sites from the fixture gateway, which the tunnel does not map: they are made with no tunnel.
      let app = await launchPhase(rig, { names: { [SITE_A]: 'a', [SOURCE_SITE]: 'v1' }, owners: ownedByPublisher(SITE_A, SOURCE_SITE) })
      await stubNativeDialogs(app)
      await addFromSite(app, ORIGIN_A, 1)
      await devGrant(app, grantRequest(SOURCE_ORIGIN, manifestOf('app.orivon.integrations.arw', 'Arweave source site')))
      await addFromSite(app, SOURCE_ORIGIN, 2)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      setSettings(profile, { 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true })
      app = await launchPhase(rig, { names: { [SITE_A]: 'a', [SOURCE_SITE]: 'v1', [SMALL_SITE]: { 'content.arw': `ar://${SMALL_ID}` } }, owners: ownedByPublisher(SITE_A, SOURCE_SITE), reuse: profile })
      const chrome = findChrome(app)
      const on = await waitFor(async () => await chrome.getAttribute('#tunnel-btn', 'data-tunnel') === 'on')
      check('the whole browser is on the tunnel: the tunnel button is on', on)
      const problemsBefore = new Set(logOf(profile).filter((line) => line.includes('[problem ')))

      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const hello = await shownPage(app, chrome, `${HELLO}/`, LOAD_TIMEOUT_MS)
      check(`the protocol integration's page loads its body (${JSON.stringify(hello)})`, hello?.title === 'hello' && hello.text.includes('Hello from fixproto.'))

      await clickAddressBarRetrying(chrome, SMALL_SITE)
      const small = await waitForTab(chrome, { title: BODY_TITLE }, LOAD_TIMEOUT_MS)
      check(`the name read through the installed data source loads its body (${JSON.stringify(small.info)})`, small.ok)
      const reached = socks.requests.filter((request) => request.destination === STORE_NAME && request.port === store.port)
      check(`the source read its store through the tunnel, by name (${JSON.stringify(reached.map((request) => [request.destination, request.addressType]))})`, reached.length > 0 && reached.every((request) => request.addressType === 'domain'))
      check(`and the store was read for the site (${String(store.reads.length)} reads)`, store.reads.some((read) => read.id === SMALL_ID))

      await new Promise<void>((resolve) => { setTimeout(resolve, 2_000) })
      const lines = logOf(profile)
      const problems = lines.filter((line) => line.includes('[problem ') && !problemsBefore.has(line))
      check(`no problem was noted for either load (${JSON.stringify(problems)})`, problems.length === 0)
      const denied = lines.filter((line) => line.includes('a mount named a page that main has no load in flight for'))
      check(`and no mount was denied for a page with no load in flight (${JSON.stringify(denied)})`, denied.length === 0)
    } finally {
      await rig.close()
      await socks.close()
      await store.close()
    }
  })
}, TEST_TIMEOUT_MS)
