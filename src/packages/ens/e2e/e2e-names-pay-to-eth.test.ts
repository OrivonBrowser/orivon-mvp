// `NAMES_PAY_0_1` over Orivon's own ENS resolver, from a real page in the real shell: a site the person let look up the account a name is paid to is answered what a `.eth`
// name holds for a coin, written as the module declares it, with the source that answered and whether it proved the answer. The test build's fixture names stand for the
// chain: `pay.eth` holds an Ethereum account in lower case and a Bitcoin address, and its answers say `fixture` and are never proven. A coin the name holds nothing for is `null`,
// which is an answer; a name the resolver cannot read, a namespace nothing serves and a coin no account is checked for are refused as `resolve` refuses them. The report counts
// how the lookups ended and says nothing of the name or the account.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-names-pay-to-eth.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { delay } from '../../../../test/support/smoke-helpers.mjs'
import { reportedLookups } from '../../../../test/integrations/agent-name-lookup-support.js'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const GNOSIS = 0x80000064
const FIXTURE = { by: 'fixture', proven: false }
/** What a test build's resolver holds: a name with an Ethereum account and a Bitcoin address, and nothing else. */
const FIXTURES = { 'pay.eth': { 'addr.60': LOWER, 'addr.0': BITCOIN } }
/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify(FIXTURES) } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A site that has been let look up the account a name is paid to: its own origin, asked and allowed through the real question. */
async function allowedSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_PAY_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_PAY_0_1', functions: ['payTo'] }] })
  return { site, view }
}

it('[app:names-pay-to-eth-reads-the-ens-account] asks before answering, then answers the account a .eth name holds on each coin with where it came from', async () => {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, 'pay-eth-asks')
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_PAY_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')

  // The page learns nothing while the person decides, and the question names what is asked, how risky it is and who would answer.
  await delay(ABSENCE_SETTLE_MS)
  expect(asked.settled()).toBe(false)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'Find which account names such as alice.eth are paid to', tag: 'NAMES_PAY_0_1', risk: 'Low', on: true })
  const lines = rows[0]?.detail.split('\n') ?? []
  expect(lines.some((line) => line.startsWith("Answered by Orivon's ENS resolver (a hidden program of ens.orivon.eth) for .eth"))).toBe(true)
  expect(lines).toContain('What it learns: the names the site asks about and the coin it asks for')
  expect((await panelFits(panel)).fits).toBe(true)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_PAY_0_1', functions: ['payTo'] }] })

  // An account held in lower case is written in EIP-55 case, a Bitcoin address as it is held, a coin the name holds nothing for is null, and a fixture is never proven.
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', 60])).toEqual({ value: { recipient: CHECKSUMMED, provenance: FIXTURE } })
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', 0])).toEqual({ value: { recipient: BITCOIN, provenance: FIXTURE } })
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', GNOSIS])).toEqual({ value: { recipient: null, provenance: FIXTURE } })
  // The grant stays: the same ask is answered without a question, and a name in capitals is the name it is.
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['PAY.ETH', 60])).toMatchObject({ value: { recipient: CHECKSUMMED } })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('answers a name the fixture resolver lacks and a namespace nothing serves as unavailable, and a coin no account is checked for or a value that is no name as invalid', async () => {
  const { site, view } = await allowedSite('pay-eth-refused')
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['nobody.eth', 60])).toEqual({ error: 'unavailable' })
  for (const name of ['pay.fixturens', 'pay.sol', 'pay']) expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', [name, 60]), name).toEqual({ error: 'unavailable' })
  for (const coinType of [0x80000000, 0x80000001, 501, -1]) expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', coinType]), String(coinType)).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['not a name!', 60])).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', [42, 60])).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth'])).toEqual({ error: 'invalid' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('gives the answer to the site that asked and to no other: a second site asks for itself', async () => {
  const first = await allowedSite('pay-eth-first')
  const second = await startAppServer()
  servers.push(second)
  await registerBareSite(app, second.origin, 'pay-eth-second')
  const view = await visit(app, chrome, `${second.origin}/`)
  const asked = askUseTracked(second, view, ['NAMES_PAY_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })
  expect(await callCode(second, view, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', 60])).toEqual({ error: 'no-handle' })
  const back = await visit(app, chrome, `${first.site.origin}/`)
  expect(await callCode(first.site, back, 'NAMES_PAY_0_1', 'payTo', ['pay.eth', 60])).toMatchObject({ value: { recipient: CHECKSUMMED } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('counts the lookups the resolver answered and the one it could not, in the report, and says nothing of the name or the account', async () => {
  const { lookups, preview } = await reportedLookups(app, chrome)
  // Five lookups of the fixture name were answered (four by the first spec, one by the first site again) and `nobody.eth` was the one that failed; every other call was refused before the resolver was asked.
  expect(lookups).toEqual({ answered: 5, refusedOffchain: 0, failed: 1 })
  expect(preview).not.toBe('')
  for (const secret of ['pay.eth', 'nobody.eth', CHECKSUMMED, LOWER, BITCOIN]) expect(preview.toLowerCase(), secret).not.toContain(secret.toLowerCase())
}, QA_TEST_TIMEOUT_MS)
