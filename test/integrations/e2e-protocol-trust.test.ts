// What a page that an integration serves for a scheme it claims shows of trust, in the real shell. With the protocol of
// test/apps/integrations/fixture-protocol/ added, `fixproto://hello/` is a page the integration answered, and it shows no more than the integration
// is worth to a Web3 Score provider, whether Orivon ships the integration or the person added it (this spec adds it):
//   - observed at Level 2, and judged by its address, `fixproto://hello`; the provider here judges it Level 4;
//   - while the provider has yet to say how well the integration is rated, the shield says it is still checking, at Level 2 and with no word of a cap;
//   - an integration no provider rates caps the page at Level 2, and the Web3 Score page and the main page of the site info both say who served it,
//     what the mount reads and that nobody rates it;
//   - rated Level 3 it caps the page at Level 3, and rated Level 4 it caps nothing: the page shows the Level 4 its address was judged;
//   - a site that holds a broad grant is held before its page loads while the integration is not rated Level 4, with the question naming the
//     integration where the server is; once it is rated Level 4 the same page loads with no question;
//   - a code grant a site is given while the integration is rated Level 4 is recorded as given under a checked load, so the site is held before
//     its page runs once the integration is no longer rated Level 4, with the question naming the group.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-trust.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { pressReject, waitConfirm } from '../support/confirm-support.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { heldQuestion, HOLDING_TITLE, LOAD_TIMEOUT_MS, onHoldingPage, pressHeld } from '../web3/reask-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { readScore } from '../web3/score-provider-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { FILES_KEPT_MS, HELD_BACK_MS, installedIntegrationId, readServedBy, seedBroadGrant, shieldNow, startTrustProvider } from './protocol-trust-support.js'
import { readRows } from './use-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 50 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 9 + HELD_BACK_MS * 4 + 300_000
const PROVIDER_NAME = 'Protocol trust provider'
// How a page names the integration a site offered: its name and the site beside it.
const SERVED_A = `${NAME_A} from ${SITE_A}`
const HELLO = 'fixproto://hello'
const HELD = 'fixproto://held'
const HELD_HOST = 'held.fixproto.orivon'
const CODED = 'fixproto://coded'
const CODED_HOST = 'coded.fixproto.orivon'
const CODED_ORIGIN = `https://${CODED_HOST}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const page = (title: string, words: string): { status: number, type: string, body: string } => ({
  status: 200, type: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><title>${title}</title><p>${words}</p>`
})
/** The page's own script: asked by a message, it has an event signed, which asks for the broad right to sign with NOSTR_0_1, and notes what came of it. */
const ASK_TO_SIGN = `window.addEventListener('message', (event) => {
  if (!event.data || event.data.askToSign !== true) return
  window.nostr.signEvent({ created_at: 1700000000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }).then(
    () => { window.__signed = { signed: true } },
    (error) => { window.__signed = { error: String((error && error.code) || error) } }
  )
})`
const coded = {
  index: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>coded</title><p>A site that asks to sign.</p><script src="app.js"></script>' },
  'app.js': { status: 200, type: 'text/javascript', body: ASK_TO_SIGN }
}
const TABLE = { hello: { index: page('hello', 'Hello from fixproto.') }, held: { index: page('held', 'A site that holds a broad grant.') }, coded }

/** The code grants saved for `origin`, as `<code>/<group>` with the load each was given under. */
function savedCodeGrants (userData: string, origin: string): string[] {
  const file = join(userData, 'grants', originHash(origin), 'codes.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { grants?: Array<{ code: string, group: string, givenUnder?: string }> }
  return (parsed.grants ?? []).map((grant) => `${grant.code}/${grant.group} ${grant.givenUnder ?? 'unrecorded'}`).sort()
}

type Score = Awaited<ReturnType<typeof readScore>>

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (app: ElectronApplication, level: string, wanted: string): Promise<Score> {
  let last = await readScore(app, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(app, level)
  return last
}

it('shows a page an integration served for its scheme no more trust than the integration is rated, holds one whose site has a broad grant until it is rated Level 4, and says who served it', async () => {
  await runPhase('protocol-trust', async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, table: TABLE })) }, {})
    const provider = await startTrustProvider(PROVIDER_NAME)
    provider.judge('website', `address:${HELLO}`, 'Hello page', 4)
    provider.judge('website', `address:${HELD}`, 'Held page', 4)
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, {
        names: { [SITE_A]: 'a' },
        owners: ownedByPublisher(SITE_A),
        env: { ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS), ORIVON_TEST_WALLET_MNEMONIC: PHRASE },
        seed: async (dir) => {
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': provider.address } }))
          seedBroadGrant(dir, `https://${HELD_HOST}`)
        }
      })
      const live = app
      const chrome = findChrome(live) as Page
      await stubNativeDialogs(live)
      const userData = profileOf(live)
      const go = async (address: string): Promise<void> => { await clickAddressBarRetrying(chrome, address) }
      /** Opens `address` once the files the provider kept for the last load are asked for again, and waits for the page the tab shows. */
      const visit = async (address: string, title: string): Promise<boolean> => {
        await chrome.waitForTimeout(FILES_KEPT_MS + 500)
        await go(address)
        return (await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok
      }

      // ---- 1. the protocol is added, and a provider that rates the page's address and holds back what it says of the integration ----
      await startInstall(live, ORIGIN_A)
      await waitQuestion(live, 90_000)
      await answerQuestion(live, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(live)).length === 1, 90_000)).toBe(true)
      const integration = installedIntegrationId(userData, 'fix')
      check(`the install left a record the integration is judged under (${String(integration)})`, integration !== undefined)
      if (integration === undefined) return
      provider.holdBack('integration', integration)

      // ---- 2. while the provider has yet to say how the integration is rated ----
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await go(`${HELLO}/`)
      check('the page of the integration is the tab\'s', (await waitForTab(chrome, { title: 'hello' }, LOAD_TIMEOUT_MS)).ok)
      let checking = await shieldNow(chrome)
      for (let attempt = 0; attempt < 40 && !checking.label.includes('still checking'); attempt += 1) {
        await chrome.waitForTimeout(250)
        checking = await shieldNow(chrome)
      }
      check(`the shield says it is still checking, at Level 2 though the address was judged Level 4 (${checking.level}, ${checking.label})`, checking.level === '2' && checking.label.includes('still checking'))
      check('and it speaks of no cap yet', !checking.label.includes('capped'))

      // ---- 3. an integration nobody rates ----
      provider.release('integration', integration)
      let capped = await shieldNow(chrome)
      for (let attempt = 0; attempt < 60 && !capped.label.includes('capped by its source'); attempt += 1) {
        await chrome.waitForTimeout(250)
        capped = await shieldNow(chrome)
      }
      check(`the shield asks again by itself and says the level is capped once the provider answered (${capped.level}, ${capped.label})`, capped.level === '2' && capped.label.includes(`capped by its source (${SERVED_A})`) && !capped.label.includes('still checking'))
      const unrated = await readUntil(live, '2', 'Capped at Level 2')
      check(`the page shows Level 2 (${unrated.level})`, unrated.level === '2' && unrated.heading === 'Website level 2')
      check(`the Web3 Score page says why (${unrated.text.slice(0, 500).replaceAll('\n', ' | ')})`, unrated.text.includes(`Capped at Level 2: loaded through ${SERVED_A}, which is not rated by any Web3 Score provider.`))
      check(`the shield's label says the level is capped by its source (${unrated.label})`, unrated.label.includes(`capped by its source (${SERVED_A})`))
      check('the page was judged by its own address, which the provider was asked for', provider.asked.length > 0 && unrated.text.includes(`Address ${HELLO}`))
      const servedUnrated = await readServedBy(live, chrome, 'protocol-trust-unrated')
      check(`the Web3 Score page says who served it and that nobody rates it (${servedUnrated.score.text})`, servedUnrated.score.text.includes(`Served by ${SERVED_A}`) && servedUnrated.score.text.includes(`${SERVED_A} is not rated by any Web3 Score provider, so a page it serves shows at most Level 2.`))
      check(`the main page of the site info says the same, with the address and what the mount reads (${servedUnrated.main.text})`, servedUnrated.main.text.includes(`Served by ${SERVED_A}`) && servedUnrated.main.text.includes(`the address ${HELLO}`))
      check(`each page draws one block, and the integration's mark shows no level (${JSON.stringify([servedUnrated.score.count, servedUnrated.main.count, servedUnrated.score.mark, servedUnrated.main.mark])})`, servedUnrated.score.count === 1 && servedUnrated.main.count === 1 && servedUnrated.score.mark === null && servedUnrated.main.mark === null)

      // ---- 4. the site that holds a broad grant is held while the integration is not rated Level 4 ----
      await go(`${HELD}/`)
      check('the tab shows the holding page', await onHoldingPage(chrome))
      const asked = await heldQuestion(live, HELD_HOST)
      check('and the question is on screen', asked !== undefined)
      if (asked !== undefined) {
        const said = await readQuestion(asked)
        check(`it names the integration where the server is (${said.message})`, said.message.includes(`Orivon cannot check what ${SERVED_A} sends`))
        await pressHeld(asked, 'Not now')
      }
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check('the page stays held after Not now', (await waitForTab(chrome, { title: HOLDING_TITLE }, 1_000)).ok)

      // ---- 5. rated Level 3 ----
      provider.judge('integration', integration, NAME_A, 3)
      check('the page of the integration loads again', await visit(`${HELLO}/`, 'hello'))
      const level3 = await readUntil(live, '3', 'Capped at Level 3')
      check(`it shows no more than Level 3 (${level3.level})`, level3.level === '3' && level3.heading === 'Website level 3')
      check(`the Web3 Score page says why (${level3.text.slice(0, 500).replaceAll('\n', ' | ')})`, level3.text.includes(`Capped at Level 3: loaded through ${SERVED_A}, which is rated Level 3.`))
      check(`the shield's label says so (${level3.label})`, level3.label.includes(`capped by its source (${SERVED_A})`))
      const servedRated = await readServedBy(live, chrome)
      check(`the integration's mark is drawn at Level 3 (${JSON.stringify([servedRated.score.mark, servedRated.main.mark])})`, servedRated.score.mark === '3' && servedRated.main.mark === '3')

      // ---- 6. rated Level 4: nothing is capped ----
      provider.judge('integration', integration, NAME_A, 4)
      check('the page of the integration loads once more', await visit(`${HELLO}/`, 'hello'))
      const own = await readUntil(live, '4', 'judged by')
      check(`it shows the Level 4 its address was judged (${own.level})`, own.level === '4' && own.heading === 'Website level 4')
      check('and neither its label nor its page speaks of a cap', !own.label.includes('capped') && !own.text.includes('Capped at'))
      const servedOwn = await readServedBy(live, chrome, 'protocol-trust-rated')
      check(`the Web3 Score page says the integration lowers no page (${servedOwn.score.text})`, servedOwn.score.text.includes(`${SERVED_A} is rated Level 4 by ${PROVIDER_NAME}, so it lowers no page it serves.`))
      check(`its mark is drawn at Level 4 (${JSON.stringify([servedOwn.score.mark, servedOwn.main.mark])})`, servedOwn.score.mark === '4' && servedOwn.main.mark === '4')

      // ---- 7. the site that holds the broad grant loads with no question once the integration is rated Level 4 ----
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await go(`${HELD}/`)
      check('the page of the site loads', (await waitForTab(chrome, { title: 'held' }, LOAD_TIMEOUT_MS)).ok)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check('and the person was asked nothing', await heldQuestion(live, HELD_HOST, 1_000) === undefined)

      // ---- 8. a code grant given while the integration is rated Level 4 is asked about again once it is not ----
      // The page's own address is not judged, so the question about the code it asks for is drawn: a page rated Level 4 is answered unasked.
      provider.judge('integration', integration, NAME_A, 4)
      check('the page that asks to sign loads while the integration is rated Level 4', await visit(`${CODED}/`, 'coded'))
      check('and its own script is running', await waitFor(async () => await pageValue(live, `${CODED_ORIGIN}/`, 'typeof window.nostr === "object"') === true, 30_000))
      const nonce = JSON.stringify(`${String(Date.now())}-${String(Math.random())}`)
      const post = `window.__asked === ${nonce} ? 1 : (window.__asked = ${nonce}, window.postMessage({ askToSign: true }, '*'), 1)`
      check('the page asks to have an event signed', await waitFor(async () => await pageValue(live, `${CODED_ORIGIN}/`, post) === 1, 30_000))
      const signQuestion = await waitQuestion(live, 60_000).catch(() => undefined)
      if (signQuestion === undefined) {
        const state = await pageValue(live, `${CODED_ORIGIN}/`, 'JSON.stringify({ nostr: typeof window.nostr, asked: window.__asked ?? null, signed: window.__signed ?? null })')
        const overlays = await Promise.all(live.windows().filter((window) => window.url().includes('overlay=') && !window.isClosed()).map(async (window) => `${window.url().slice(-60)} => ${await window.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '?')}`))
        check(`the page's call to sign drew a question (${String(state)}; ${overlays.join(' || ')}; the grants on disk: ${savedCodeGrants(userData, CODED_ORIGIN).join(', ')})`, false)
        return
      }
      const signSaid = await readQuestion(signQuestion)
      check(`the question is the page's own, about the signing it asks for (${signSaid.origin}: ${signSaid.choices.join(' | ')})`, signSaid.origin.includes(CODED) && signSaid.choices.length > 0)
      await answerQuestion(live, 'Allow on this site')
      const given = await waitFor(() => savedCodeGrants(userData, CODED_ORIGIN).length > 0, 30_000)
      check(`the grant is saved as given under a checked load, since the integration was rated Level 4 then (${savedCodeGrants(userData, CODED_ORIGIN).join(', ')})`, given && savedCodeGrants(userData, CODED_ORIGIN).every((row) => row.endsWith(' checked')))
      await pressReject(await waitConfirm(live))
      check('the signature itself is turned down, which leaves the grant', await waitFor(async () => { const answer = await pageValue(live, `${CODED_ORIGIN}/`, 'JSON.stringify(window.__signed ?? null)'); return typeof answer === 'string' && answer.includes('denied') }, 30_000))

      check('the same page loads again while the integration is rated Level 4', await visit(`${CODED}/`, 'coded'))
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check('and the person was asked nothing about the grant', await heldQuestion(live, CODED_HOST, 1_000) === undefined)

      provider.withdraw('integration', integration)
      await chrome.waitForTimeout(FILES_KEPT_MS + 500)
      await go(`${CODED}/`)
      check('once no provider rates the integration, the tab shows the holding page before the page runs', await onHoldingPage(chrome))
      const codedAsked = await heldQuestion(live, CODED_HOST)
      check('and the question is on screen', codedAsked !== undefined)
      if (codedAsked !== undefined) {
        const said = await readQuestion(codedAsked)
        check(`it names the integration where the server is (${said.message})`, said.message.includes(`Orivon cannot check what ${SERVED_A} sends`))
        const rows = await readRows(codedAsked)
        check(`and lists the grant, by its code (${JSON.stringify(rows.map((row) => [row.tag, row.detail, row.words]))})`, rows.some((row) => `${row.tag} ${row.detail}`.includes('NOSTR_0_1')))
        await pressHeld(codedAsked, 'Not now')
      }
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check('the page stays held after Not now', (await waitForTab(chrome, { title: HOLDING_TITLE }, 1_000)).ok)

      check(`the provider was asked for the integration (${provider.asked.join(', ')})`, provider.asked.some((path) => path.startsWith('/score/integration/')))
      check('no native dialog was asked', (await noNativeDialogs(live)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await provider.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
