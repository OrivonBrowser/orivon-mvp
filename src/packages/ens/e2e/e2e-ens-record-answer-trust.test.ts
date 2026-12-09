// What a page opened from a `.eth` name shows of trust, in the real shell: the name resolver that chose the record is the ENS package's row, which the browser adds at a profile's first start, and the
// page is held to the lower of its content's level and that row's. With a provider that judges the page's content Level 4 at the name and rates every other integration the build ships Level 4:
//   - Level 2 while no provider rates the ENS row: the shield says the page is capped by its source, and the Web3 Score page names the resolver that chose the record;
//   - Level 4 once the row is rated Level 4.
// The rule is core's, held for every resolver (`test/integrations/e2e-record-answer-trust.test.ts` proves it on fixture resolvers); this spec reads it for this package's row. The names are fixtures that
// answer at the turn of the package's row, so a name of `.eth` rests on it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-record-answer-trust.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { LOAD_TIMEOUT_MS } from '../../../../test/web3/reask-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import { ensResolverId, readScore, shippedSourceIds } from '../../../../test/web3/score-provider-support.js'
import { FILES_KEPT_MS, startTrustProvider } from '../../../../test/integrations/protocol-trust-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 4 + 300_000
const ENS_NAME = 'record-answer.eth'
const RESOLVER_WORDS = "was resolved by Orivon's ENS resolver"
const ENS_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>ens record fixture</title><body>opened from the ENS resolver\'s record</body>' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The content identifier the fixture gateway gives `files`: the same for the same files, so the provider can judge it before the rig that serves it exists. */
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

it('holds a page opened from a `.eth` name to the lower of its content and the ENS resolver that chose the record, and says which resolver it rests on', async () => {
  await runPhase('ens-record-answer-trust', async (check) => {
    const ensCid = await identifierOf(ENS_PAGE)
    const rig = await startRig({ ens: ENS_PAGE }, {})
    const provider = await startTrustProvider('Record answer provider')
    provider.judge('website', `cid:${ensCid}`, 'ENS record page', 4, [ENS_NAME])
    const ensId = await ensResolverId()
    for (const { id, name } of await shippedSourceIds()) if (id !== ensId) provider.judge('integration', id, name, 4)
    let app: ElectronApplication | undefined
    try {
      check('the rig serves the page at the identifier its record names', rig.gateway.roots['ens'] === ensCid)
      app = await launchPhase(rig, {
        names: { [ENS_NAME]: 'ens' },
        // The fixture names answer at the turn of Orivon's own ENS resolver, so a name of `.eth` rests on it.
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

      check('a name of the ENS resolver opens', await visit(`https://${ENS_NAME}/`, 'ens record fixture'))
      const ens = await readUntil(live, '2', 'Capped at Level 2')
      check(`the page shows Level 2 while no provider rates the ENS resolver (${ens.level}, ${ens.label})`, ens.level === '2' && ens.label.includes('capped by its source'))
      check(`and the Web3 Score page names the ENS resolver (${ens.text.slice(0, 600)})`, ens.text.includes(RESOLVER_WORDS))
      provider.judge('integration', ensId, "Orivon's ENS resolver", 4)
      check('the name opens again', await visit(`https://${ENS_NAME}/`, 'ens record fixture'))
      const rated = await readUntil(live, '4', 'was resolved by')
      check(`the page shows Level 4 once the ENS resolver is rated Level 4 (${rated.level}, ${rated.label})`, rated.level === '4' && !rated.label.includes('capped by its source'))

      check('no native dialog was asked', (await noNativeDialogs(live)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await provider.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
