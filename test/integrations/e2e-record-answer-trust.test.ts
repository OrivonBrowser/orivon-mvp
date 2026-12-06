// What a page opened from a name resolver's record shows of trust, in the real shell. With the resolver of
// test/apps/integrations/fixturens-resolver/ added, site.fixturens opens from the content its table names, and a provider that judges that
// content Level 4 at that name and rates every integration Orivon ships Level 4 gives:
//   - Level 2 while no provider rates the resolver that chose the record: the shield says the page is capped by its source and names the resolver, and
//     the Web3 Score page says the name was resolved by the resolver and that the page is capped at Level 2;
//   - Level 3 once the resolver is rated Level 3, though everything else the page rests on is rated Level 4, and Level 4 once it is rated Level 4 (an installed
//     resolver is judged on the integration subject, as a built-in one and an installed source are, so it can lend any of the four levels);
//   - for a name of the built-in `.eth` resolver, Level 2 while that resolver is not rated, and Level 4 once it is: the rule holds a built-in row as it
//     holds an installed one.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-record-answer-trust.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { LOAD_TIMEOUT_MS } from '../web3/reask-support.js'
import { launchPhase, profileOf, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { ensResolverId, readScore, shippedSourceIds } from '../web3/score-provider-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes } from './protocol-support.js'
import { FILES_KEPT_MS, installedIntegrationId, startTrustProvider } from './protocol-trust-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 8 + 300_000
const RESOLVER_SITE = 'fixturens-resolver.eth'
const NAME = 'site.fixturens'
const ADDRESS = `https://${NAME}/`
const ENS_NAME = 'record-answer.eth'
const RESOLVER_NAME = 'Fixture names'
const PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>record answer fixture</title><body>opened from a resolver\'s record</body>' }
const ENS_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>ens record fixture</title><body>opened from the built-in resolver\'s record</body>' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The content identifier the fixture gateway gives `files`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function identifierOf (files: Record<string, string>): Promise<string> {
  const probe = await startFixtureGateway({ page: files }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

type Score = Awaited<ReturnType<typeof readScore>>

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (app: ElectronApplication, level: string, wanted: string): Promise<Score> {
  let last = await readScore(app, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(app, level)
  return last
}

it('holds a page opened from a record to the lower of its source and the name resolver that chose the record, installed or built in, and says which resolver it rests on', async () => {
  await runPhase('record-answer-trust', async (check) => {
    const cid = await identifierOf(PAGE)
    const ensCid = await identifierOf(ENS_PAGE)
    const resolver = await withDeclaredTree(fixturensResolverFiles({ names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
    const rig = await startRig({ resolver, page: PAGE, ens: ENS_PAGE }, {})
    const provider = await startTrustProvider('Record answer provider')
    provider.judge('website', `cid:${cid}`, 'Record answer page', 4, [NAME])
    provider.judge('website', `cid:${ensCid}`, 'Built-in record page', 4, [ENS_NAME])
    const ensId = await ensResolverId()
    for (const { id, name } of await shippedSourceIds()) if (id !== ensId) provider.judge('integration', id, name, 4)
    let app: ElectronApplication | undefined
    try {
      check('the rig serves each page at the identifier its record names', rig.gateway.roots['page'] === cid && rig.gateway.roots['ens'] === ensCid)
      app = await launchPhase(rig, {
        names: { [RESOLVER_SITE]: 'resolver', [ENS_NAME]: 'ens' },
        // The resolver's site names the account that controls it, so its install proves who publishes it; the name it resolves stays a fixture no chain proved.
        owners: ownedByPublisher(RESOLVER_SITE),
        // The fixture names answer at the turn of Orivon's own ENS resolver, so a name of `.eth` rests on it and not on the resolver the run adds.
        env: { ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS), ORIVON_TEST_NAMES_IN_PLACE_OF: 'https://ens.orivon.eth#ens' },
        seed: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': provider.address } })) }
      })
      const live = app
      const chrome = findChrome(live) as Page
      await stubNativeDialogs(live)
      /** Opens `address` once the files the provider kept for the last load are asked for again, and waits for the page the tab shows. */
      const visit = async (address: string, title: string): Promise<boolean> => {
        await chrome.waitForTimeout(FILES_KEPT_MS + 500)
        await clickAddressBarRetrying(chrome, address)
        return (await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok
      }

      // ---- 1. the resolver is added, and no provider rates it ----
      await startInstall(live, `https://${RESOLVER_SITE}`)
      await waitQuestion(live, 90_000)
      await answerQuestion(live, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(live)).length === 1, 90_000)).toBe(true)
      const resolverId = installedIntegrationId(profileOf(live), 'fixturens')
      check(`the install left a record the resolver is rated under (${String(resolverId)})`, resolverId !== undefined)
      if (resolverId === undefined) return
      check('the page the resolver named opens', await visit(ADDRESS, 'record answer fixture'))
      const unrated = await readUntil(live, '2', 'Capped at Level 2')
      check(`the page shows Level 2 though its content was judged Level 4 and its source is rated Level 4 (${unrated.level}, ${unrated.label})`, unrated.level === '2')
      check(`the shield says it is capped by its source, naming the resolver (${unrated.label})`, unrated.label.includes('capped by its source') && unrated.label.includes(RESOLVER_NAME))
      check(`the Web3 Score page says the name was resolved by the resolver (${unrated.text.slice(0, 600)})`, unrated.text.includes(`This site's name was resolved by ${RESOLVER_NAME}, which chose the record its files were loaded from.`))
      check(`and that the page is capped at Level 2 through the resolver, which no provider rates (${unrated.text.slice(0, 600)})`, /Capped at Level 2: loaded through [^.]*Fixture names/.test(unrated.text) && unrated.text.includes('not rated by any Web3 Score provider'))

      // ---- 2. rated Level 3: the lowest of what the page rests on ----
      provider.judge('integration', resolverId, RESOLVER_NAME, 3)
      check('the page opens again', await visit(ADDRESS, 'record answer fixture'))
      const third = await readUntil(live, '3', 'Capped at Level 3')
      check(`the page shows Level 3 once the resolver is rated Level 3 (${third.level}, ${third.label})`, third.level === '3')
      check(`the shield names the resolver as the cap (${third.label})`, third.label.includes('capped by its source') && third.label.includes(RESOLVER_NAME))
      check(`the Web3 Score page still says which resolver the name was resolved by (${third.text.slice(0, 600)})`, third.text.includes(`was resolved by ${RESOLVER_NAME}`))

      // ---- 2b. rated Level 4: the resolver puts no cap on the page ----
      provider.judge('integration', resolverId, RESOLVER_NAME, 4)
      check('the page opens once more', await visit(ADDRESS, 'record answer fixture'))
      const fourth = await readUntil(live, '4', 'was resolved by')
      check(`the page shows Level 4 once the resolver is rated Level 4 (${fourth.level}, ${fourth.label})`, fourth.level === '4' && !fourth.label.includes('capped by its source'))

      // ---- 3. a built-in resolver is held to the same rule ----
      check('a name of the built-in .eth resolver opens', await visit(`https://${ENS_NAME}/`, 'ens record fixture'))
      const ens = await readUntil(live, '2', 'Capped at Level 2')
      check(`the page shows Level 2 while no provider rates the built-in resolver (${ens.level}, ${ens.label})`, ens.level === '2' && ens.label.includes('capped by its source'))
      check(`and the Web3 Score page names the built-in resolver (${ens.text.slice(0, 600)})`, ens.text.includes("was resolved by Orivon's ENS resolver"))
      provider.judge('integration', ensId, "Orivon's ENS resolver", 4)
      check('the built-in name opens again', await visit(`https://${ENS_NAME}/`, 'ens record fixture'))
      const rated = await readUntil(live, '4', 'was resolved by')
      check(`the page shows Level 4 once the built-in resolver is rated Level 4 (${rated.level}, ${rated.label})`, rated.level === '4' && !rated.label.includes('capped by its source'))

      check('no native dialog was asked', (await noNativeDialogs(live)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await provider.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
