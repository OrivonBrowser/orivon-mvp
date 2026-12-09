// What a page shows of trust when the integration that served it runs on the fly for a site, and once the person adds that integration: the same
// declaration gets the same verdict, so the same level and the same note. The site of test/apps/integrations/fixture-protocol/ declares its protocol
// with `onTheFly`; a link in its page opens `fixproto://hello/` in a tab beside the site's, after one question. A Web3 Score provider on loopback
// rates the page's address Level 4 and, at first, nothing of the integration:
//   - the page shows Level 2 and says it is capped by the integration, which nobody rates;
//   - once the provider rates the integration, named by the bundle its site's files were pinned as, the page shows Level 4 with no cap;
//   - the person adds the protocol: the row it makes is filed under the same identifier, and the same page keeps the Level 4 with no second verdict.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-on-the-fly-trust.test.ts
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { runCommand } from '../support/auth-support.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, runsAsApp, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { readScore } from '../web3/score-provider-support.js'
import { NAME_A, ORIGIN_OTF, protocolRows, SITE_OTF, siteWordsInBar } from './protocol-support.js'
import { readPage } from './protocol-serving-support.js'
import { FILES_KEPT_MS, installedIntegrationId, startTrustProvider } from './protocol-trust-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 600_000
const PROVIDER_NAME = 'On the fly trust provider'
const LINKS = `${ORIGIN_OTF}/links.html`
const HELLO = 'https://hello.fixproto.orivon'
const ADDRESS = 'address:fixproto://hello'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Score = Awaited<ReturnType<typeof readScore>>

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (app: ElectronApplication, level: string, wanted: string): Promise<Score> {
  let last = await readScore(app, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(app, level)
  return last
}

/** The view of a tab whose document has this title, once one does. */
async function viewTitled (app: ElectronApplication, chrome: Page, title: string, timeoutMs = 30_000): Promise<Page | undefined> {
  let found: Page | undefined
  await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      if (view.isClosed()) continue
      if (await view.title().catch(() => undefined) === title) { found = view; return true }
    }
    return false
  }, timeoutMs)
  return found
}

/** The bundle the site's files were pinned as for the integration it runs on the fly, written as the install record writes it. */
function runningBundle (userData: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(userData, 'integrations', 'on-the-fly-bundles', originHash(ORIGIN_OTF), 'pin.json'), 'utf8')) as { bundleHash?: string }).bundleHash
  } catch {
    return undefined
  }
}

it('files the integration a site runs on the fly under the same identifier as the row added from it, so the page shows the same level and the same note', async () => {
  await runPhase('protocol-on-the-fly-trust', async (check) => {
    const rig = await startRig({ otf: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.otf.example', protocolId: 'fix', protocolName: NAME_A, onTheFly: true })) }, {})
    const provider = await startTrustProvider(PROVIDER_NAME)
    provider.judge('website', ADDRESS, 'Hello page', 4)
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, {
        names: { [SITE_OTF]: 'otf' },
        owners: ownedByPublisher(SITE_OTF),
        env: { ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS) },
        seed: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': provider.address } })) }
      })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. the site's link opens the page of the scheme, served by the integration the site runs for itself ----
      await clickAddressBarRetrying(chrome, LINKS)
      let links: Page | undefined
      await waitFor(async () => {
        if (!(await runsAsApp(running, LINKS))) return false
        links = (tabViews(running, chrome) as Page[]).find((candidate) => !candidate.isClosed() && candidate.url() === LINKS)
        return links !== undefined
      }, 90_000)
      check('the site\'s page is open', links !== undefined)
      if (links === undefined) return
      await links.waitForLoadState('load')
      // A page names an integration that runs on the fly for a site by its name and the address the site was reached by, written as the address bar writes it.
      const siteWords = await siteWordsInBar(chrome, SITE_OTF)
      check(`the address bar writes the site by its name (${siteWords})`, siteWords.endsWith(SITE_OTF))
      if (!siteWords.endsWith(SITE_OTF)) return
      const servedOtf = `${NAME_A} from ${siteWords}`
      const onlyFrom = `fixproto:// opens only from ${siteWords}`
      await links.click('#hello', { noWaitAfter: true })
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Open')
      check('the page of the scheme is the tab\'s', (await waitForTab(chrome, { address: 'fixproto://hello/' }, 60_000)).ok)
      const bundle = await waitFor(() => runningBundle(userData) !== undefined, 30_000) ? runningBundle(userData) : undefined
      const integration = bundle === undefined ? undefined : integrationIdOf({ kind: 'pinned', bundleHash: bundle, declarationId: 'fix' })
      check(`the site's files are pinned for the integration it runs (${String(integration)})`, integration !== undefined)
      if (integration === undefined) return

      // ---- 2. no provider rates the integration ----
      const unrated = await readUntil(running, '2', 'Capped at Level 2')
      check(`the page shows Level 2 though its address was judged Level 4 (${unrated.level})`, unrated.level === '2' && unrated.heading === 'Website level 2')
      const note = `Capped at Level 2: loaded through ${servedOtf}, which is not rated by any Web3 Score provider.`
      check(`the Web3 Score page says why, as for an integration that was added (${unrated.text.slice(0, 500).replaceAll('\n', ' | ')})`, unrated.text.includes(note))
      check(`the shield's label says the level is capped by its source (${unrated.label})`, unrated.label.includes(`capped by its source (${servedOtf})`))

      // ---- 3. the provider rates it Level 4, by the bundle the site's files were pinned as ----
      provider.judge('integration', integration, NAME_A, 4)
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      const hello = await viewTitled(running, chrome, 'hello')
      await hello?.reload({ waitUntil: 'load' })
      const rated = await readUntil(running, '4', 'judged by')
      check(`the page shows the Level 4 its address was judged, with no cap (${rated.level})`, rated.level === '4' && rated.heading === 'Website level 4' && !rated.label.includes('capped') && !rated.text.includes('Capped at'))

      // ---- 4. the person adds the protocol: the same page is served by the row, and the same verdict stands ----
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const only = await viewTitled(running, chrome, onlyFrom)
      check('a tab the site did not open is told the scheme opens only from the site', only !== undefined)
      await only?.click('#add-to-browser', { noWaitAfter: true })
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      check(`the protocol is added (${JSON.stringify(protocolRows(userData))})`, await waitFor(() => JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]), 90_000))
      const added = installedIntegrationId(userData, 'fix')
      check(`the added row is filed under the identifier the integration had on the fly (${String(added)} against ${integration})`, added === integration)
      const loaded = await waitFor(async () => { const view = await viewTitled(running, chrome, 'hello', 3_000); return view !== undefined && (await readPage(view)).text.includes('Hello from fixproto.') }, 60_000)
      check('the tab that pressed Add to browser loads the page', loaded)
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      const kept = await readUntil(running, '4', 'judged by')
      check(`the page shows the same Level 4 with no cap, with no second verdict asked for (${kept.level}, ${kept.label})`, kept.level === '4' && !kept.label.includes('capped') && !kept.text.includes('Capped at'))
      check('the page is served from the host of its scheme', (tabViews(running, chrome) as Page[]).some((view) => view.url().startsWith(`${HELLO}/`)))
      check('no native dialog was asked', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await provider.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
