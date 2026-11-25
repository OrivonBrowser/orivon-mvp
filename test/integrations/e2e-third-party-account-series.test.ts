// A site's series of Ethereum transactions signed by an installed Account that signs several requests in one call, in the real shell. The Account lists
// `sign-many` for its Ethereum key and holds the key on a device of its own (the fixture is given the device's public key, and the spec plays the device): the
// wallet asks it once for the three transactions of the series, judges each signature by the rules of its payload type, and only then sends them; one signature
// that is not the step's own ends the series with nothing sent, the words on the sheet and the places of the address given back.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-account-series.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { seriesRoutes } from '../apps/integrations/series-site/site.mjs'
import { confirmGone, pressConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { MANY_ORIGIN, MANY_PRINCIPAL, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, answerMany, askedMany, askedOne, deviceSigns, giveDeviceKey, waitAskedMany } from './third-party-account-series-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

const TARGET = '0x00000000000000000000000000000000000000c1'
const WORDS = 'does not match its key'
const servers: AppServer[] = []
let chain: RunningSeriesChain
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  chain = await startSeriesChain()
  run = await launchAccountRig({ signMany: true, env: { ORIVON_TEST_ETH_RPC: chain.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
  const installed = await installFrom(app, MANY_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await giveDeviceKey(app, MANY_PRINCIPAL)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await chain?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Answer = { ok: true, value: unknown } | { ok: false, code: string }

/** Four bytes that tell the steps of one case from the steps of every other, since the chain is one for the whole run. */
const dataOf = (scene: number, step: number): string => `0x${scene.toString(16).padStart(2, '0')}${step.toString(16).padStart(2, '0')}beef`
const seriesOf = (scene: number): object => ({ chainId: 1, steps: [1, 2, 3].map((step) => ({ to: TARGET, data: dataOf(scene, step), gas: 60_000 })) })

/** A site on its own origin that sends a series from a button, opened in the tab in front, holding nothing: its first call asks which Account answers. */
async function newSite (id: string): Promise<{ readonly server: AppServer, readonly view: Page }> {
  const server = await startAppServer(seriesRoutes())
  servers.push(server)
  await registerBareSite(app, server.origin, id)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** Puts the series in the page's box and presses Send; the call goes on until the person answers its questions and its sheet. Returns the answers the page listed before. */
async function pressSend (view: Page, series: object): Promise<number> {
  const before = await view.locator('#answers li').count()
  await view.fill('#series', JSON.stringify(series))
  await view.click('#send')
  return before
}

async function answerAfter (view: Page, before: number): Promise<Answer> {
  await view.waitForFunction((count) => document.querySelectorAll('#answers li').length > count, before, { timeout: 60_000 })
  return JSON.parse((await view.locator('#answers li').nth(before).textContent()) ?? '{}') as Answer
}

/** Answers the question the site's first call draws with the installed Account and Allow on this site. */
async function chooseTheAccount (): Promise<void> {
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const names = await panel.locator('.q .q-option .q-option-message').allTextContents()
  const at = names.indexOf('Fixture Keys')
  expect(at, `the Account that holds the Ethereum key is among those that could answer: ${JSON.stringify(names)}`).toBeGreaterThanOrEqual(0)
  await panel.locator('.q .q-option').nth(at).click()
  await answerQuestion(app, 'Allow on this site')
}

const sentCount = async (count: number): Promise<void> => {
  expect(await waitFor(() => chain.sent.length === count, 30_000), `the node holds ${String(count)} transactions; it holds ${String(chain.sent.length)}`).toBe(true)
}

it('[app:eth-0-1-series-signs-in-one-call-with-an-installed-account] asks an Account that lists sign-many once for the whole series, sends each transaction signed by its key, and asks it for no signature one at a time', async () => {
  const { view } = await newSite('series-many')
  const first = chain.nonceOf(DEVICE_ADDRESS)
  const before = chain.sent.length
  const asked = await pressSend(view, seriesOf(1))
  await chooseTheAccount()
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)

  const requests = await waitAskedMany(app, MANY_PRINCIPAL, 1)
  expect(requests.map((request) => request.payloadType)).toEqual(['eth-transaction', 'eth-transaction', 'eth-transaction'])
  expect(new Set(requests.map((request) => request.path))).toEqual(new Set(["m/44'/60'/0'/0/0"]))
  await answerMany(app, MANY_PRINCIPAL, requests.map(deviceSigns))
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)

  const answer = await answerAfter(view, asked)
  expect(answer).toMatchObject({ ok: true, value: { state: 'sending', chainId: 1 } })
  await sentCount(before + 3)
  const sent = chain.sent.slice(before)
  expect(sent.map((transaction) => transaction.nonce)).toEqual([first, first + 1, first + 2])
  expect(sent.map((transaction) => transaction.data)).toEqual([dataOf(1, 1), dataOf(1, 2), dataOf(1, 3)])
  expect(new Set(sent.map((transaction) => transaction.from))).toEqual(new Set([DEVICE_ADDRESS]))
  // One call for the series, and no request of it asked again.
  expect((await askedMany(app, MANY_PRINCIPAL)).map((list) => list.length)).toEqual([3])
  expect(await askedOne(app, MANY_PRINCIPAL)).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-sends-nothing-when-an-installed-account-lies-in-one-step] sends nothing when the signature the Account answers for the second step is another step\'s, says so on the sheet and gives the page nothing', async () => {
  const { view } = await newSite('series-many-lie')
  const first = chain.nonceOf(DEVICE_ADDRESS)
  const before = chain.sent.length
  const calls = (await askedMany(app, MANY_PRINCIPAL)).length
  const asked = await pressSend(view, seriesOf(2))
  await chooseTheAccount()
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)

  const requests = await waitAskedMany(app, MANY_PRINCIPAL, calls + 1)
  expect(requests).toHaveLength(3)
  // Well formed, a real signature of the device's key, and of the third step's transaction: not the second's.
  const honest = requests.map(deviceSigns)
  await answerMany(app, MANY_PRINCIPAL, [honest[0] as string, honest[2] as string, honest[2] as string])
  const failure = await sheet.locator('.cs-failure').textContent({ timeout: 15_000 })
  expect(failure).toContain(WORDS)
  await sheet.locator('.cs-close').click({ timeout: 2_000 }).catch(() => {})
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)

  expect(await answerAfter(view, asked)).toEqual({ ok: false, code: 'unavailable' })
  expect(chain.sent.length).toBe(before)
  // The places of the series were given back, so the address signs its next transaction at the first of them.
  expect(chain.nonceOf(DEVICE_ADDRESS)).toBe(first)
  // The Account was not asked again, one request at a time, for what it had answered wrong.
  expect((await askedMany(app, MANY_PRINCIPAL)).length).toBe(calls + 1)
  expect(await askedOne(app, MANY_PRINCIPAL)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
