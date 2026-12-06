// `NAMES_0_1` and `NAMES_OWNER_0_1` from a real page in the real shell: a site the person let look up names is answered the records of a `.eth` name as the
// module declares them, with the source that answered and whether it proved the answer. The test build's fixture names stand for the
// chain: their records say `fixture` and are never proven. A name the resolver cannot look up, and a namespace nothing serves, are `unavailable`; a name with no record answers
// `{ ownerDefault: null, records: [] }`, unproven. `nobody.eth` is unavailable here because the test build's fixture resolver vouches for nothing it lacks.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-names.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FIXTURE_OWNER } from '../../src/protocols/verifier-host/fixture-resolver.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const REFERENCE = 'ab'.repeat(32)
const HELD_BY = `0x${'a1'.repeat(20)}`
/** What a test build's resolver holds: a name with a contenthash and three text records, and one with only a text record. */
const FIXTURES = {
  'bisq.eth': { contenthash: `ipfs://${CID}`, 'content.https': 'https://example.com/app', 'content.bzz': `bzz://${REFERENCE}`, url: 'https://example.com/about' },
  'plain.eth': { 'content.https': 'https://example.org/' },
  'held.eth': { 'content.https': 'https://example.org/held', owner: HELD_BY },
  'shop.og': { 'content.https': 'https://example.net/shop' }
}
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

/** A site that has been let look up names: its own origin, asked and allowed through the real question. */
async function allowedSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_0_1', functions: ['resolve'] }] })
  return { site, view }
}

it('[app:names-code-resolves] asks before answering, then answers the records of a .eth name with where they came from', async () => {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, 'names-asks')
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')

  // The page learns nothing while the person decides, and the question names what is asked, how risky it is and who would answer.
  await delay(ABSENCE_SETTLE_MS)
  expect(asked.settled()).toBe(false)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'Look up names such as bisq.eth and what they point to', tag: 'NAMES_0_1', risk: 'Low', on: true })
  // One line for each name resolver the packets hold, in the person's order: the ENS package's page for .eth, then the .og package's page for .og. A test build rates neither.
  expect(rows[0]?.detail).toBe("Answered by Orivon's ENS resolver (a hidden page of ens.orivon.eth) for .eth · Integration not rated\nAnswered by Linagee .og names (a hidden page of og.orivon.eth) for .og · Integration not rated\nA name's ending picks who answers it, and a name system added later answers its own endings.\nWhat it learns: the names the site asks about")
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_0_1', functions: ['resolve'] }] })

  // The default and the listed records are written as addresses; the link a name offers is not among them; a fixture is never proven.
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['bisq.eth'])).toEqual({
    value: {
      ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` },
      records: [{ type: 'bzz', value: `bzz://${REFERENCE}` }, { type: 'https', value: 'https://example.com/app' }],
      provenance: { by: 'fixture', proven: false }
    }
  })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['plain.eth'])).toEqual({
    value: { ownerDefault: null, records: [{ type: 'https', value: 'https://example.org/' }], provenance: { by: 'fixture', proven: false } }
  })
  // The grant stays: the same ask is answered without a question, and a name in capitals is the name it is.
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['BISQ.ETH'])).toMatchObject({ value: { ownerDefault: { type: 'ipfs' } } })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('answers a name the fixture resolver lacks, and a namespace nothing serves, as unavailable, and a value that is not a name as invalid', async () => {
  const { site, view } = await allowedSite('names-refused')
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['nobody.eth'])).toEqual({ error: 'unavailable' })
  for (const name of ['bisq.fixturens', 'bisq.sol', 'bisq']) expect(await callCode(site, view, 'NAMES_0_1', 'resolve', [name]), name).toEqual({ error: 'unavailable' })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['not a name!'])).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', [42])).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['x'.repeat(254)])).toEqual({ error: 'invalid' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('a site looks up a .og name through the same code as a .eth name, which the .og package\'s row answers when the build\'s fixtures lack it, and fails in the browser\'s words when no node proves', async () => {
  const { site, view } = await allowedSite('names-og')
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['shop.og'])).toEqual({
    value: { ownerDefault: null, records: [{ type: 'https', value: 'https://example.net/shop' }], provenance: { by: 'fixture', proven: false } }
  })
  // Nothing in the fixtures holds this one, so the package's page is asked, and it reads Ethereum only through a node that proves its answer: none does in a test build.
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['nobody.og'])).toEqual({ error: 'unavailable' })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['not a name!'])).toEqual({ error: 'invalid' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('gives the answer to the site that asked and to no other: a second site asks for itself', async () => {
  const first = await allowedSite('names-first')
  const second = await startAppServer()
  servers.push(second)
  await registerBareSite(app, second.origin, 'names-second')
  const view = await visit(app, chrome, `${second.origin}/`)
  const asked = askUseTracked(second, view, ['NAMES_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })
  expect(await callCode(second, view, 'NAMES_0_1', 'resolve', ['bisq.eth'])).toEqual({ error: 'no-handle' })
  const back = await visit(app, chrome, `${first.site.origin}/`)
  expect(await callCode(first.site, back, 'NAMES_0_1', 'resolve', ['bisq.eth'])).toMatchObject({ value: { ownerDefault: { type: 'ipfs' } } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:names-owner-answered-by-the-namespace-resolver] asks before answering, then answers which account controls a .eth name, as the namespace\'s resolver says it', async () => {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, 'owner-asks')
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_OWNER_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')

  // The page learns nothing while the person decides, and the question names what is asked and under which code.
  await delay(ABSENCE_SETTLE_MS)
  expect(asked.settled()).toBe(false)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'Find which account controls names such as alice.eth', tag: 'NAMES_OWNER_0_1', on: true })
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_OWNER_0_1', functions: ['owner'] }] })

  // A name that names no account is controlled by the fixture's, one that names one by that account, in lower case; the test build's resolver vouches for the answer as a chain would.
  expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', ['bisq.eth'])).toEqual({ value: { owner: FIXTURE_OWNER, provenance: { by: 'fixture', proven: true } } })
  expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', ['held.eth'])).toEqual({ value: { owner: HELD_BY, provenance: { by: 'fixture', proven: true } } })
  expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', ['HELD.ETH'])).toMatchObject({ value: { owner: HELD_BY } })

  // The first resolver of the namespace answers alone: a namespace nothing serves is unavailable, and a value that cannot be a name is invalid.
  for (const name of ['bisq.sol', 'bisq']) expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', [name]), name).toEqual({ error: 'unavailable' })
  expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', ['not a name!'])).toEqual({ error: 'invalid' })
  expect(await callCode(site, view, 'NAMES_OWNER_0_1', 'owner', [42])).toEqual({ error: 'invalid' })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
