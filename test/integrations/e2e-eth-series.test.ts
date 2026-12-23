// A site's series of Ethereum transactions, driven from a real page in the real shell against a small chain that a network node a site offers as a page holds in memory, which the spec holds, releases and
// changes by what it mines (test/apps/integrations/node-pages/eth-chain/): one sheet for every step, each step sent after the receipt of the one before, a condition that
// stops the series where it no longer holds and gives the unsent nonces back, a Reject that sends nothing, a step that reverts, a stop the site asks for, a series that
// goes on when its tab closes, and what the person's own grant does to it: "Only this time" ends with the site's last page without stopping a series, and a permission
// the person removes with the page open stops it at the next step. The transactions are built, read and finished by the fixture Ethereum Crypto of a site
// (test/apps/integrations/eth-crypto-fixture/), and signed by the fixture Account (test/apps/integrations/test-account/), which lists `sign-many` and holds no key: the
// spec plays its device in the background (`playDevice`), which signs each call the browser asks of it with a key of its own. The series is therefore the one an installed
// Crypto and an installed Account make of the browser's own wallet code, and the sender is the address of the device's key.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-series.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { seriesRoutes } from '../apps/integrations/series-site/site.mjs'
import { confirmGone, pressConfirm, pressReject, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, visitInNewTab } from '../support/web3site-data-support.js'
import { grantCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { readSeries } from './series-sheet-support.js'
import { installEthChain } from './eth-chain-support.js'
import type { EthChain, MinedTransaction, SentTransaction } from './eth-chain-support.js'
import { ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { ethNodeOrigin } from './eth-node-support.js'
import { ETH_NODE_SITE, FIXTURE_ACCOUNT_NAME, MANY_ORIGIN, MANY_PRINCIPAL, allowWithAccount, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, askedMany, askedOne, giveDeviceKey, playDevice } from './third-party-account-series-support.js'
import type { PlayedDevice } from './third-party-account-series-support.js'
import { closeSiteInfo, openSiteInfo, readUses, registerBareSite, startAppServer } from './use-support.js'

const CODE = 'ETH_0_1'
/** The one account of every case: the address of the Account's device, which the chain names as the sender. */
const WALLET = DEVICE_ADDRESS
const TARGET = '0x00000000000000000000000000000000000000c1'
const GATE = '0x00000000000000000000000000000000000000c2'
const OPEN = `0x${'00'.repeat(31)}01`
const CLOSED = `0x${'00'.repeat(32)}`
const FINNEY = 1_000_000_000_000_000n

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let chain: EthChain
let device: PlayedDevice
const servers: AppServer[] = []

beforeAll(async () => {
  run = await launchAccountRig({ signMany: true, ethCrypto: true, ethNode: 'chain', noBuildAccount: true })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  chain = await installEthChain(app, ethNodeOrigin(run.rig, ETH_NODE_SITE))
  const installed = await installFrom(app, MANY_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  // The wallet holds an Account to the key it answered first for a path, so the key the device has is given before anything reads it.
  await giveDeviceKey(app, MANY_PRINCIPAL)
  await installEthCrypto(app, chrome)
  device = await playDevice(app, MANY_PRINCIPAL)
}, 180_000)

afterEach(async () => {
  await chain.hold(false)
  await chain.release()
})

afterAll(async () => {
  await device?.stop()
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Step { state: string, hash: string | null, block: number | null, cost: string | null, reason: string | null, check: number | null, error: string | null }
interface Progress { id: string, state: string, chainId: number, steps: Step[] }
type Answer = { ok: true, value: any } | { ok: false, code: string } // eslint-disable-line @typescript-eslint/no-explicit-any

/** Four bytes that tell the steps of one case from the steps of every other, since the chain is one for the whole run. */
const dataOf = (scene: number, step: number): string => `0x${scene.toString(16).padStart(2, '0')}${step.toString(16).padStart(2, '0')}beef`

/**
 * A site on its own origin, registered as a Web3site that holds nothing: its first call draws the question that names the Account which answers (`allowWithAccount`). With `granted`, the
 * site holds the `series` group already and no Account is chosen for it, which only a site that signs nothing may do.
 */
async function newSite (id: string, granted = false): Promise<AppServer> {
  const server = await startAppServer(seriesRoutes())
  servers.push(server)
  await registerBareSite(app, server.origin, id)
  if (granted) expect(await grantCode(app, server.origin, CODE, ['series'])).toEqual(['series'])
  return server
}

const lines = async (view: Page): Promise<number> => await view.locator('#answers li').count()

/** What the next line of the page's list says once it is there: the answer a call came to. */
async function answerAfter (view: Page, before: number): Promise<Answer> {
  await view.waitForFunction((count) => document.querySelectorAll('#answers li').length > count, before, { timeout: 60_000 })
  return JSON.parse((await view.locator('#answers li').nth(before).textContent()) ?? '{}') as Answer
}

/** Puts the series in the page's box and presses Send; the call goes on until the person answers its sheet, and `answerAfter` reads what it came to. */
async function pressSend (view: Page, series: object): Promise<number> {
  const before = await lines(view)
  await view.fill('#series', JSON.stringify(series))
  await view.click('#send')
  return before
}

/** Asks the page for a series' status, or stops it, with the id the page was given. */
async function ask (view: Page, button: 'status' | 'cancel', id: string): Promise<Answer> {
  const before = await lines(view)
  await view.fill('#series-id', id)
  await view.click(`#${button}`)
  return await answerAfter(view, before)
}

async function statusOf (view: Page, id: string): Promise<Progress | null> {
  const answer = await ask(view, 'status', id)
  if (!answer.ok) throw new Error(`seriesStatus was refused: ${answer.code}`)
  return answer.value as Progress | null
}

/** Reads the status until `done` holds of it; the series' own clock is a receipt poll every two seconds. */
async function statusUntil (view: Page, id: string, done: (progress: Progress) => boolean, timeoutMs = 60_000): Promise<Progress> {
  let last: Progress | null = null
  const reached = await waitFor(async () => {
    last = await statusOf(view, id)
    return last !== null && done(last)
  }, timeoutMs)
  expect(reached, `the series reaches the state the spec waits for; it reads ${JSON.stringify(last)}`).toBe(true)
  return last as unknown as Progress
}

const sentCount = async (count: number): Promise<void> => {
  let held = -1
  expect(await waitFor(async () => { held = (await chain.sent()).length; return held === count }, 30_000), `the node holds ${String(count)} transactions; it holds ${String(held)}`).toBe(true)
}

const minedCount = async (count: number): Promise<void> => {
  let held = -1
  expect(await waitFor(async () => { held = (await chain.mined()).length; return held === count }, 60_000), `${String(count)} transactions are in blocks; ${String(held)} are`).toBe(true)
}

/** The line the browser wrote for a report when the series ended, after its id's first eight characters. */
async function endLine (id: string): Promise<string> {
  const pattern = new RegExp(`\\[wallet\\] series ${id.slice(0, 8)} (ended [^\\n]*)`)
  let found: RegExpExecArray | null = null
  expect(await waitFor(() => { found = pattern.exec(mainOutput(app)); return found !== null }, 30_000), 'the series writes its end for a report').toBe(true)
  return (found as unknown as RegExpExecArray)[1] as string
}

/** Every line the browser wrote for a series, never an address, an amount, data, a hash or a word of the site. */
const seriesLines = (id: string): string[] => mainOutput(app).split('\n').filter((line) => line.includes(`[wallet] series ${id.slice(0, 8)}`))

function strings (value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(strings) : []
}

/** Presses Send all on the sheet of the series just asked, and waits for it to go. */
async function confirmSheet (): Promise<void> {
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
}

const minedOf = (list: readonly MinedTransaction[], transaction: SentTransaction): MinedTransaction => {
  const found = list.find((entry) => entry.tx.hash === transaction.hash)
  if (found === undefined) throw new Error(`${transaction.hash} is not in a block`)
  return found
}

it('[app:eth-0-1-series-sends-every-step-after-one-confirmation] shows every step on one sheet, signs all at one press, sends each only after the receipt of the one before, and answers no byte of a transaction', async () => {
  const server = await newSite('series-all')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length
  const labels = ['Allow the exchange to take your USDC', 'Deposit the funds', 'List the offer']
  await chain.setCall(GATE, dataOf(1, 9), OPEN)
  const check = { to: GATE, data: dataOf(1, 9), result: OPEN }
  const series = {
    chainId: 1,
    title: 'List my offer on the exchange',
    steps: [
      { to: TARGET, data: dataOf(1, 1), value: `0x${FINNEY.toString(16)}`, label: labels[0] },
      { to: TARGET, data: dataOf(1, 2), gas: 90_000, label: labels[1], checks: [check] },
      { to: TARGET, data: dataOf(1, 3), gas: 70_000, label: labels[2] }
    ]
  }

  const askedOfDevice = (await askedMany(app, MANY_PRINCIPAL)).length
  const preparedBefore = (await ethCryptoState(app)).prepared.length
  await chain.hold(true)
  const asked = await pressSend(view, series)
  await allowWithAccount(app)
  const sheet = await waitConfirm(app)
  const read = await readSeries(sheet)
  // One sheet reads the whole series: the totals, then each step with the site's words apart, and its condition in the box that names the Crypto that worded it.
  expect(read.totals.headline).toBe('Send 3 transactions in a row')
  expect(read.totals.rows).toEqual(expect.arrayContaining(['Steps: 3', `Nonces: ${String(first)} to ${String(first + 2)}`]))
  expect(read.title?.words).toBe('List my offer on the exchange')
  expect(read.steps.map((step) => step.number)).toEqual(['1', '2', '3'])
  expect(read.steps.map((step) => step.site?.words)).toEqual(labels)
  expect(read.steps.map((step) => step.checks.length)).toEqual([0, 1, 0])
  expect(read.steps[1]?.checks[0]).toMatch(/^Sent only if .+ still answers /)
  expect(read.steps.some((step) => step.checksInSiteBox)).toBe(false)
  expect(read.steps[1]?.checksSaidIn).toBe('Said by Test Ethereum')
  expect(read.steps[1]?.gas).toContain('90,000')
  expect(read.closing).toContain('sent only after the one before is in a block and succeeded')
  expect((await chain.sent()).length).toBe(before)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)

  const answer = await answerAfter(view, asked)
  expect(answer).toMatchObject({ ok: true, value: { state: 'sending', chainId: 1 } })
  const id = (answer as { value: Progress }).value.id
  expect((answer as { value: Progress }).value.steps).toHaveLength(3)

  // The first transaction is out and not in a block, so nothing else is sent; each next one goes only once the one before is in a block.
  await sentCount(before + 1)
  expect((await statusUntil(view, id, (progress) => progress.steps[0]?.state === 'sent')).steps.map((step) => step.state)).toEqual(['sent', 'waiting', 'waiting'])
  expect(await chain.pending()).toHaveLength(1)
  const stepOne = (await chain.release(1))[0]
  await sentCount(before + 2)
  expect((await chain.sent())[before + 1]?.headWhenSent).toBeGreaterThanOrEqual(stepOne?.block ?? Infinity)
  expect((await statusUntil(view, id, (progress) => progress.steps[1]?.state === 'sent')).steps.map((step) => step.state)).toEqual(['mined', 'sent', 'waiting'])
  const stepTwo = (await chain.release(1))[0]
  await sentCount(before + 3)
  expect((await chain.sent())[before + 2]?.headWhenSent).toBeGreaterThanOrEqual(stepTwo?.block ?? Infinity)
  await chain.release()

  const done = await statusUntil(view, id, (progress) => progress.state !== 'sending')
  expect(done.state).toBe('done')
  const sent = (await chain.sent()).slice(before)
  const inBlocks = await chain.mined()
  expect(done.steps.map((step) => ({ state: step.state, hash: step.hash, block: step.block, reason: step.reason }))).toEqual(sent.map((transaction) => ({ state: 'mined', hash: transaction.hash, block: minedOf(inBlocks, transaction).block, reason: null })))
  expect(done.steps.map((step) => step.cost)).toEqual(sent.map((transaction) => `0x${(minedOf(inBlocks, transaction).gasUsed * minedOf(inBlocks, transaction).effectiveGasPrice).toString(16)}`))

  // What was signed is what the sheet said: this account's transactions, the nonces in a row, each handed to the node once.
  expect(sent.map((transaction) => transaction.nonce)).toEqual([first, first + 1, first + 2])
  expect(sent.map((transaction) => transaction.data)).toEqual([dataOf(1, 1), dataOf(1, 2), dataOf(1, 3)])
  expect(new Set(sent.map((transaction) => transaction.from))).toEqual(new Set([WALLET]))
  expect(new Set(sent.map((transaction) => transaction.to))).toEqual(new Set([TARGET]))
  expect(new Set(sent.map((transaction) => transaction.chainId))).toEqual(new Set([1]))
  expect(sent.map((transaction) => transaction.value)).toEqual([FINNEY, 0n, 0n])
  expect(sent.slice(1).map((transaction) => transaction.gas)).toEqual([90_000n, 70_000n])
  const counts = (await chain.snapshot()).sendCounts
  expect(sent.every((transaction) => counts.get(transaction.raw) === 1)).toBe(true)
  // The installed Crypto said what the series is, then built each step once, and was asked nothing else but how it stands; the installed Account was asked once for the three of them and for none one at a time.
  const prepared = (await ethCryptoState(app)).prepared.slice(preparedBefore)
  expect(prepared[0], 'the installed Crypto says what the series is first').toBe('sendSeries')
  expect(prepared.filter((name) => name !== 'sendSeries' && name !== 'seriesStatus'), 'the installed Crypto built each step of the series').toEqual(['signTransaction', 'signTransaction', 'signTransaction'])
  expect((await askedMany(app, MANY_PRINCIPAL)).slice(askedOfDevice).map((list) => list.length), 'the Account was asked once for the whole series').toEqual([3])
  expect(await askedOne(app, MANY_PRINCIPAL), 'the Account was asked for no signature one at a time').toEqual([])

  // No answer the page received holds a signed transaction: every string is a hash's length or less, and none is a raw the node was handed.
  const answers = await view.locator('#answers li').allTextContents()
  const text = strings(answers.map((line) => JSON.parse(line) as unknown))
  expect(Math.max(...text.map((each) => each.length))).toBeLessThanOrEqual(66)
  for (const transaction of sent) expect(answers.some((line) => line.includes(transaction.raw.slice(2, 42)))).toBe(false)

  // The report line says how it ended and holds nothing of the series.
  expect(await endLine(id)).toBe('ended done: 3 of 3 mined')
  const written = seriesLines(id).join('\n')
  expect(written).not.toMatch(/0x[0-9a-f]{6}/i)
  for (const word of [...labels, 'exchange', WALLET.slice(2, 10), TARGET.slice(-6)]) expect(written).not.toContain(word)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-stops-where-a-check-fails] sends the first step, skips the step whose condition the first one changed, sends nothing after it, and gives its nonce to the address\'s next transaction', async () => {
  const server = await newSite('series-check')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length
  const condition = { to: GATE, data: dataOf(2, 9), result: OPEN }
  await chain.setCall(GATE, condition.data, OPEN)
  // The first step, once mined, is what changes the answer the second step's condition expects.
  await chain.onMined(dataOf(2, 1), [{ to: GATE, data: condition.data, answer: CLOSED }])

  const asked = await pressSend(view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(2, 1), gas: 60_000, label: 'Move the funds' },
    { to: TARGET, data: dataOf(2, 2), gas: 60_000, label: 'Use the funds', checks: [condition] },
    { to: TARGET, data: dataOf(2, 3), gas: 60_000, label: 'Tell everyone' }
  ] })
  await allowWithAccount(app)
  await confirmSheet()
  const answer = await answerAfter(view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id

  const ended = await statusUntil(view, id, (progress) => progress.state !== 'sending')
  expect(ended.state).toBe('failed')
  expect(ended.steps.map((step) => [step.state, step.reason, step.check])).toEqual([['mined', null, null], ['skipped', 'check-failed', 0], ['skipped', null, null]])
  expect(ended.steps.map((step) => step.hash === null)).toEqual([false, true, true])
  expect(ended.steps[1]?.error).toBe('a condition the site set no longer held, so this step was not sent')
  // The series is over, so the node holds the one transaction it was sent: the third was never sent.
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first])
  expect(await chain.nonceOf(WALLET)).toBe(first + 1)

  // The condition was read as the person's address would, at a block that holds the first step.
  const stepOne = minedOf(await chain.mined(), (await chain.sent())[before] as SentTransaction)
  const reads = await chain.callsTo(GATE, condition.data)
  expect(reads.length).toBeGreaterThan(0)
  expect(reads.at(-1)?.from?.toLowerCase()).toBe(WALLET)
  expect(BigInt(String(reads.at(-1)?.block))).toBeGreaterThanOrEqual(BigInt(stepOne.block))

  // The second step's place was never used, so the next series from the address signs there.
  const next = await pressSend(view, { chainId: 1, steps: [{ to: TARGET, data: dataOf(2, 4), gas: 60_000 }] })
  await confirmSheet()
  const again = await answerAfter(view, next)
  expect(again.ok).toBe(true)
  await sentCount(before + 2)
  expect((await chain.sent()).at(-1)?.nonce).toBe(first + 1)
  expect((await statusUntil(view, (again as { value: Progress }).value.id, (progress) => progress.state !== 'sending')).state).toBe('done')
  expect(await endLine(id)).toBe('ended failed: 1 of 3 mined')
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-rejected-sends-nothing] sends nothing when the person rejects, answers denied, and signs the next series at the first nonce', async () => {
  const server = await newSite('series-rejected')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length

  const asked = await pressSend(view, { chainId: 1, steps: [{ to: TARGET, data: dataOf(3, 1), gas: 60_000 }, { to: TARGET, data: dataOf(3, 2), gas: 60_000 }] })
  await allowWithAccount(app)
  const signedBefore = device.signed()
  const askedBefore = [(await askedMany(app, MANY_PRINCIPAL)).length, (await askedOne(app, MANY_PRINCIPAL)).length]
  await pressReject(await waitConfirm(app))
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await answerAfter(view, asked)).toEqual({ ok: false, code: 'denied' })
  expect(await view.inputValue('#series-id')).toBe('')
  expect((await chain.sent()).length).toBe(before)
  expect(await chain.nonceOf(WALLET)).toBe(first)
  // The Account was never asked to sign what the person declined.
  expect(device.signed()).toBe(signedBefore)
  // Nor was it asked, whatever it would have answered.
  expect([(await askedMany(app, MANY_PRINCIPAL)).length, (await askedOne(app, MANY_PRINCIPAL)).length]).toEqual(askedBefore)

  // Nothing was held for the declined series: the address is free and its first place is the next one's.
  const next = await pressSend(view, { chainId: 1, steps: [{ to: TARGET, data: dataOf(3, 3), gas: 60_000 }] })
  await confirmSheet()
  const answer = await answerAfter(view, next)
  expect(answer.ok).toBe(true)
  expect((await statusUntil(view, (answer as { value: Progress }).value.id, (progress) => progress.state !== 'sending')).state).toBe('done')
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first])
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-series-reverted-step-stops-the-rest] ends the series at the step that reverted, tells what it cost, and sends no step after it', async () => {
  const server = await newSite('series-reverted')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length
  await chain.reverts(dataOf(4, 2))

  const asked = await pressSend(view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(4, 1), gas: 60_000 },
    { to: TARGET, data: dataOf(4, 2), gas: 60_000 },
    { to: TARGET, data: dataOf(4, 3), gas: 60_000 }
  ] })
  await allowWithAccount(app)
  await confirmSheet()
  const answer = await answerAfter(view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id
  const ended = await statusUntil(view, id, (progress) => progress.state !== 'sending')
  expect(ended.state).toBe('failed')
  const reverted = minedOf(await chain.mined(), (await chain.sent())[before + 1] as SentTransaction)
  expect(reverted.status).toBe(0)
  expect(ended.steps.map((step) => [step.state, step.reason])).toEqual([['mined', null], ['failed', 'reverted'], ['skipped', null]])
  // The reverted step still cost what it used, and its block is the one that holds it.
  expect(ended.steps[1]).toMatchObject({ block: reverted.block, cost: `0x${(reverted.gasUsed * reverted.effectiveGasPrice).toString(16)}`, error: 'the transaction was mined and reverted' })
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first, first + 1])
  expect(await chain.nonceOf(WALLET)).toBe(first + 2)
  expect(await endLine(id)).toBe('ended failed: 1 of 3 mined')
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-series-cancel-sends-no-more] reads stopping while the step that is out is waited for, then cancelled with nothing after it sent', async () => {
  const server = await newSite('series-cancel')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length
  // The second step is taken by the node and kept out of every block until the spec lets it in.
  await chain.hold({ data: dataOf(5, 2) })

  const asked = await pressSend(view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(5, 1), gas: 60_000 },
    { to: TARGET, data: dataOf(5, 2), gas: 60_000 },
    { to: TARGET, data: dataOf(5, 3), gas: 60_000 }
  ] })
  await allowWithAccount(app)
  await confirmSheet()
  const answer = await answerAfter(view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id
  await sentCount(before + 2)
  expect((await statusUntil(view, id, (progress) => progress.steps[1]?.state === 'sent')).steps.map((step) => step.state)).toEqual(['mined', 'sent', 'waiting'])

  expect(await ask(view, 'cancel', id)).toEqual({ ok: true, value: true })
  const stopping = await statusOf(view, id)
  expect(stopping?.state).toBe('stopping')
  expect(stopping?.steps.map((step) => step.state)).toEqual(['mined', 'sent', 'skipped'])
  // Held back, the transaction that is out is still waited for, and the address stays held until it is in a block.
  expect(await chain.pending()).toHaveLength(1)

  await chain.release()
  const ended = await statusUntil(view, id, (progress) => progress.state !== 'stopping')
  expect(ended.state).toBe('cancelled')
  expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'mined', 'skipped'])
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first, first + 1])
  expect(await ask(view, 'cancel', id)).toEqual({ ok: true, value: false })
  expect(await endLine(id)).toBe('ended cancelled by the site: 2 of 3 mined')
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-outlives-the-page] goes on after its tab closes, and the site opened again reads it done by the id it kept, which no other site can read', async () => {
  const server = await newSite('series-outlives')
  const opened = await visitInNewTab(app, chrome, `${server.origin}/`)
  const before = (await chain.sent()).length
  const minedBefore = (await chain.mined()).length
  await chain.hold({ data: dataOf(6, 2) })

  const asked = await pressSend(opened.view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(6, 1), gas: 60_000 },
    { to: TARGET, data: dataOf(6, 2), gas: 60_000 },
    { to: TARGET, data: dataOf(6, 3), gas: 60_000 }
  ] })
  await allowWithAccount(app)
  await confirmSheet()
  const answer = await answerAfter(opened.view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id
  await sentCount(before + 2)

  // The person confirmed the whole series: closing the only tab of the site leaves the second step out and the third unsent, and neither is dropped.
  await closeSiteTab(app, chrome, opened.tabId, server.origin)
  await chain.release()
  await minedCount(minedBefore + 3)
  expect((await chain.sent()).length).toBe(before + 3)
  expect(await endLine(id)).toBe('ended done: 3 of 3 mined')

  // The page is opened again: it kept the id, and the series reads done with every step in a block.
  const reopened = await visitInNewTab(app, chrome, `${server.origin}/`)
  expect(await reopened.view.inputValue('#series-id')).toBe(id)
  const read = await statusOf(reopened.view, id)
  expect(read?.state).toBe('done')
  expect(read?.steps.map((step) => step.state)).toEqual(['mined', 'mined', 'mined'])

  // Another site, given the same group (it signs nothing, so no Account is chosen for it), is told the id is unknown to it, and cannot stop it.
  const other = await newSite('series-outlives-other', true)
  const stranger = await visit(app, chrome, `${other.origin}/`)
  expect(await ask(stranger, 'status', id)).toEqual({ ok: true, value: null })
  expect(await ask(stranger, 'cancel', id)).toEqual({ ok: true, value: false })
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-series-outlives-the-page] goes on when the tab closes under a grant given for this time only, which ended with the visit', async () => {
  const server = await newSite('series-this-time')
  const opened = await visitInNewTab(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length
  const minedBefore = (await chain.mined()).length

  const asked = await pressSend(opened.view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(7, 1), gas: 60_000 },
    { to: TARGET, data: dataOf(7, 2), gas: 60_000 },
    { to: TARGET, data: dataOf(7, 3), gas: 60_000 }
  ] })
  await allowWithAccount(app, FIXTURE_ACCOUNT_NAME, 'Only this time')
  await chain.hold(true)
  await confirmSheet()
  const answer = await answerAfter(opened.view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id
  await sentCount(before + 1)

  // The site's last page closes with the first step out: the grant ends with the visit, which is not the person taking it back, so the series goes on to its end.
  await closeSiteTab(app, chrome, opened.tabId, server.origin)
  await chain.hold(false)
  await chain.release()
  await minedCount(minedBefore + 3)
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first, first + 1, first + 2])
  expect(await endLine(id)).toBe('ended done: 3 of 3 mined')

  // The grant did end: the site opened again is asked, and the series it began reads done.
  const reopened = await visitInNewTab(app, chrome, `${server.origin}/`)
  const pressed = await lines(reopened.view)
  await reopened.view.click('#status')
  await answerQuestion(app, 'Only this time')
  const read = await answerAfter(reopened.view, pressed)
  expect(read).toMatchObject({ ok: true, value: { id, state: 'done' } })
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:eth-0-1-series-stops-when-the-permission-is-removed] stops at the next step, with the words for a removed permission, when the person removes it with the site\'s page open', async () => {
  const server = await newSite('series-removed')
  const view = await visit(app, chrome, `${server.origin}/`)
  const first = await chain.nonceOf(WALLET)
  const before = (await chain.sent()).length

  const asked = await pressSend(view, { chainId: 1, steps: [
    { to: TARGET, data: dataOf(8, 1), gas: 60_000 },
    { to: TARGET, data: dataOf(8, 2), gas: 60_000 },
    { to: TARGET, data: dataOf(8, 3), gas: 60_000 }
  ] })
  await allowWithAccount(app, FIXTURE_ACCOUNT_NAME, 'Only this time')
  await chain.hold(true)
  await confirmSheet()
  const answer = await answerAfter(view, asked)
  expect(answer.ok).toBe(true)
  const id = (answer as { value: Progress }).value.id
  await sentCount(before + 1)

  // The person takes the permission back in the site's own popover while the first step waits for a block. The grant lasted this visit only, and the visit is not over.
  const popup = await openSiteInfo(app, chrome)
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
  const row = '.use-row[data-code="ETH_0_1"][data-group="series"]'
  expect((await readUses(popup)).filter((use) => use.code === CODE).map((use) => [use.group, use.once, use.on])).toEqual([['series', true, true]])
  await popup.click(`${row} .switch`)
  await popup.waitForSelector(`${row}.off`)
  await closeSiteInfo(app, popup)

  await chain.hold(false)
  await chain.release()
  expect(await endLine(id)).toBe('ended cancelled: 1 of 3 mined')
  expect((await chain.sent()).slice(before).map((transaction) => transaction.nonce)).toEqual([first])
  expect(await chain.nonceOf(WALLET)).toBe(first + 1)

  // The removed permission is given again, only so that the page can read how the series ended: that is not a reason to have it go on.
  expect(await grantCode(app, server.origin, CODE, ['series'])).toEqual(['series'])
  const read = await statusOf(view, id)
  expect(read?.state).toBe('cancelled')
  expect(read?.steps.map((step) => [step.state, step.reason])).toEqual([['mined', null], ['skipped', 'revoked'], ['skipped', null]])
  expect(read?.steps[1]?.error).toBe('you removed the site\'s permission, so this step was not sent')
  expect((await chain.sent()).length).toBe(before + 1)
}, QA_TEST_TIMEOUT_MS * 3)
