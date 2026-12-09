// A site's series of Ethereum transactions signed by an installed Account that signs several requests in one call, in the real shell. The Account lists
// `sign-many` for its Ethereum key and holds the key on a device of its own (the fixture is given the device's public key, and the spec plays the device): the
// wallet asks it once for the three transactions of the series, judges each signature by the rules of its payload type, and only then sends them; one signature
// that is not the step's own ends the series with nothing sent, the words on the sheet and the places of the address given back. The fixture Account also names a panel, which the one sheet of
// the series lays under the steps (they scroll in the band over it), so the Account may show the person its work while it signs; the fixture's panel only says what it was asked, and the
// fixture signs the whole series in one call (`sign-many`), never step by step. The person's Cancel while the Account works ends the series and takes the panel away.
// The transactions are built, read and finished by the fixture Ethereum Crypto (`test/apps/integrations/eth-crypto-fixture/`), installed and made the Ethereum Crypto before any site
// connects, so what the Account is asked to sign is what an installed Crypto asked for and not what the build's own Crypto would have made.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-account-series.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { seriesRoutes } from '../apps/integrations/series-site/site.mjs'
import { cancelOffered, confirmGone, pressCancel, pressConfirm, waitConfirm } from '../support/confirm-support.js'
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
import { ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { DEVICE_ADDRESS, answerMany, askedMany, askedOne, deviceSigns, giveDeviceKey, waitAskedMany } from './third-party-account-series-support.js'
import { sheetLayout, waitForPageAt, windowViews } from './panel-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

const TARGET = '0x00000000000000000000000000000000000000c1'
const MANY_PANEL = `${MANY_ORIGIN}/panel.html`
const WORDS = 'does not match its key'
const servers: AppServer[] = []
let chain: RunningSeriesChain
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  chain = await startSeriesChain()
  run = await launchAccountRig({ signMany: true, ethCrypto: true, env: { ORIVON_TEST_ETH_RPC: chain.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  await installEthCrypto(app, chrome)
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
  // The three transactions were built and finished by the fixture Ethereum Crypto the series went through, and the site's address was spelled by it.
  const crypto = await ethCryptoState(app)
  expect(crypto.prepared, 'the installed Crypto was handed each step of the series to build').toEqual(['signTransaction', 'signTransaction', 'signTransaction'])
  expect([crypto.calls.prepare, crypto.calls.finish], 'the installed Crypto built and finished one request for each step').toEqual([3, 3])
  expect(crypto.calls.addressFromKey, 'the address of the site was spelled by the installed Crypto').toBeGreaterThan(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-sends-nothing-when-an-installed-account-lies-in-one-step] sends nothing when the signature the Account answers for the second step is another step\'s, says so on the sheet and gives the page nothing', async () => {
  const { view } = await newSite('series-many-lie')
  const first = chain.nonceOf(DEVICE_ADDRESS)
  const before = chain.sent.length
  const calls = (await askedMany(app, MANY_PRINCIPAL)).length
  const built = (await ethCryptoState(app)).calls.prepare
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
  expect((await ethCryptoState(app)).calls.prepare, 'the installed Crypto built the three requests the Account answered wrong').toBe(built + 3)
  expect(chain.sent.length).toBe(before)
  // The places of the series were given back, so the address signs its next transaction at the first of them.
  expect(chain.nonceOf(DEVICE_ADDRESS)).toBe(first)
  // The Account was not asked again, one request at a time, for what it had answered wrong.
  expect((await askedMany(app, MANY_PRINCIPAL)).length).toBe(calls + 1)
  expect(await askedOne(app, MANY_PRINCIPAL)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-signs-through-the-installed-accounts-panel] lays the panel of the Account that signs under the steps of the one sheet, scrolls the steps in the band over it, tells it the series, and takes it away when the Account has answered', async () => {
  const { view } = await newSite('series-panel')
  const first = chain.nonceOf(DEVICE_ADDRESS)
  const before = chain.sent.length
  const calls = (await askedMany(app, MANY_PRINCIPAL)).length
  const asked = await pressSend(view, seriesOf(3))
  await chooseTheAccount()
  const sheet = await waitConfirm(app)

  expect(await waitFor(async () => (await windowViews(app, MANY_PANEL)).panel?.visible === true, 30_000), 'the Account\'s panel was never laid over the sheet').toBe(true)
  const panel = await waitForPageAt(app, MANY_PANEL)
  await panel.waitForLoadState('load')
  // The panel is told the series' own words and code, and nothing of the steps' or the site's.
  expect(await waitFor(async () => (await panel.locator('#operation').textContent()) === 'Send 3 transactions in a row (ETH_0_1)', 30_000), await panel.locator('body').innerText()).toBe(true)
  expect(await sheet.locator('.cs-shownby').getAttribute('title')).toBe(`Shown by Fixture Keys (${MANY_ORIGIN})`)

  // The steps are in the band over the panel, which scrolls; the totals keep their height whole and the buttons stay in the window.
  expect(await sheet.locator('.cs[data-panel] .cs-top .cs-series .cs-sstep').count()).toBe(3)
  expect(await sheet.locator('.cs-series').count()).toBe(1)
  const band = await sheet.evaluate(() => {
    const top = document.querySelector<HTMLElement>('.cs-top')
    const facts = document.querySelector<HTMLElement>('.cs-facts-scroll')
    const closing = document.querySelector<HTMLElement>('.cs-series-closing')
    if (top === null || facts === null || closing === null) return null
    const scrolls = top.scrollHeight > top.clientHeight + 1
    top.scrollTop = top.scrollHeight
    const reachable = closing.getBoundingClientRect().bottom <= top.getBoundingClientRect().bottom + 1
    top.scrollTop = 0
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cs-reject, .cs-confirm')).map((button) => button.getBoundingClientRect())
    return { scrolls, reachable, totalsWhole: facts.scrollHeight <= facts.clientHeight + 1, buttonsInPage: buttons.length === 2 && buttons.every((at) => at.top >= 0 && at.bottom <= window.innerHeight) }
  })
  expect(band).toEqual({ scrolls: true, reachable: true, totalsWhole: true, buttonsInPage: true })

  // The panel lies between the band of the steps and the foot, in a box of its own that no step reaches into.
  const layout = await sheetLayout(sheet)
  const views = await windowViews(app, MANY_PANEL)
  const at = views.sheet as { x: number, y: number, width: number, height: number }
  const laid = views.panel as { x: number, y: number, width: number, height: number }
  expect(laid.y).toBeGreaterThanOrEqual(at.y + layout.top.y + layout.top.height)
  expect(laid.y + laid.height).toBeLessThanOrEqual(at.y + layout.foot.y)
  expect(laid.height, 'the panel keeps at least the room the least sheet leaves a panel').toBeGreaterThanOrEqual(100)

  await pressConfirm(sheet)
  const requests = await waitAskedMany(app, MANY_PRINCIPAL, calls + 1)
  expect(requests).toHaveLength(3)
  // While the Account works the sheet waits with its panel still laid, and offers Cancel.
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  expect((await windowViews(app, MANY_PANEL)).panel?.visible).toBe(true)
  await answerMany(app, MANY_PRINCIPAL, requests.map(deviceSigns))
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await waitFor(async () => (await windowViews(app, MANY_PANEL)).panel === null, 20_000), 'the panel went with the sheet').toBe(true)

  expect(await answerAfter(view, asked)).toMatchObject({ ok: true, value: { state: 'sending', chainId: 1 } })
  await sentCount(before + 3)
  const sent = chain.sent.slice(before)
  expect(sent.map((transaction) => transaction.nonce)).toEqual([first, first + 1, first + 2])
  expect(sent.map((transaction) => transaction.data)).toEqual([dataOf(3, 1), dataOf(3, 2), dataOf(3, 3)])
  expect(new Set(sent.map((transaction) => transaction.from))).toEqual(new Set([DEVICE_ADDRESS]))
  expect(await askedOne(app, MANY_PRINCIPAL)).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('ends the series with nothing sent when the person cancels while the Account works, and takes the panel away with the sheet', async () => {
  const { view } = await newSite('series-panel-cancel')
  const first = chain.nonceOf(DEVICE_ADDRESS)
  const before = chain.sent.length
  const calls = (await askedMany(app, MANY_PRINCIPAL)).length
  const asked = await pressSend(view, seriesOf(4))
  await chooseTheAccount()
  const sheet = await waitConfirm(app)
  expect(await waitFor(async () => (await windowViews(app, MANY_PANEL)).panel?.visible === true, 30_000), 'the Account\'s panel was never laid over the sheet').toBe(true)
  await pressConfirm(sheet)
  await waitAskedMany(app, MANY_PRINCIPAL, calls + 1)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)

  await pressCancel(sheet)
  expect(await answerAfter(view, asked)).toEqual({ ok: false, code: 'denied' })
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await waitFor(async () => (await windowViews(app, MANY_PANEL)).panel === null, 20_000), 'the panel went with the sheet').toBe(true)
  expect(chain.sent.length).toBe(before)
  // The places of the series were given back, so the address signs its next transaction at the first of them.
  expect(chain.nonceOf(DEVICE_ADDRESS)).toBe(first)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
