// The Ledger Account fixture against a Nano X in software: Speculos running Ledger's Ethereum app 1.22.5 behind a virtual USB device with
// Ledger's ids (test/support/speculos/). The Account is installed from a site, the device is connected to it in its panel (the strip in the
// sheet is the approval), the Account is set up from its page in orivon://settings/integrations (the panel in the sheet shares the host's session) to add an account, and the wallet's own requests are answered by the real app: a personal
// message and an EIP-1559 transaction are signed with the buttons pressed on the emulated screen, the signatures recover to the address the
// seed gives, and a rejection on the device reaches the wallet as a refusal and a dApp's `personal_sign` through window.ethereum as 4001.
// The Ethereum app is built the first time (a few minutes).
// Opt-in: the spec skips, with the reason on the console, where Docker or /dev/uhid is missing; ORIVON_REQUIRE_SPECULOS=1 turns that into a failure.
// The seed's phrase is published with Speculos: nothing here is ever sent a coin.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ledger-account.test.ts
import { bytesToHex } from '@noble/hashes/utils.js'
import { recoverAddress, serializeTransaction } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { confirmGone, finishConfirm, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NANO_STOP_MS, SEED_ADDRESS, plugEmulatedNanoX, review, speculosAvailable } from '../support/speculos/speculos.ts'
import type { EmulatedNanoX } from '../support/speculos/speculos.ts'
import { ethDigest, ethPayload } from '../../src/packages/coin-lib/sign-payloads/eth.js'
import { seam } from './channel-support.js'
import { allowOnThisSite, refused, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { LEDGER_PANEL_URL, LEDGER_PRINCIPAL, launchLedgerSite, openLedgerSheet } from './ledger-account-support.js'
import { waitForPageAt, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const availability = await speculosAvailable()
if (availability !== true && process.env['ORIVON_REQUIRE_SPECULOS'] === '1') throw new Error(`Speculos is required but unavailable: ${availability}`)
if (availability !== true) console.warn(`[e2e-ledger-account] skipped: ${availability}`)
const suite = availability === true ? describe : describe.skip

const PATH = 'm/44\'/60\'/0\'/0/0'
const SCHEME = 'secp256k1-ecdsa'
const CONNECT_WORDS = 'Connect your Ledger with its USB cable.'
/** The first build of the app, and the pull of the image, come before the first test. */
const FIRST_RUN_MS = 20 * 60_000
/** The servers and the Electron run close before the Nano X is stopped. */
const TEARDOWN_MS = 30_000 + NANO_STOP_MS

type Payload = 'eth-transaction' | 'eth-personal-message' | 'eth-typed-data'
interface Operated { readonly ok: boolean, readonly signature?: unknown, readonly reason?: string }
interface Listed { readonly id: string, readonly label: string, readonly state: string }

let nano: EmulatedNanoX
let chain: RunningSeriesChain
let run: PanelRun
let app: ElectronApplication
const servers: AppServer[] = []

const hostCall = async <T>(name: string): Promise<T> => await seam<T>(app, 'call', LEDGER_PRINCIPAL, name)
/** What the standards router answers when the wallet asks the Ledger Account for `fn`. */
async function asked (fn: string, ...args: unknown[]): Promise<{ readonly ok: boolean, readonly value?: unknown, readonly code?: string }> {
  return await seam(app, 'routed', { code: 'ACCOUNT_0_1', fn, args, provider: LEDGER_PRINCIPAL, timeoutMs: 120_000 })
}
const accounts = async (): Promise<Listed[]> => (await asked('accountList')).value as Listed[]

/** Asks the Account to sign `body` as the wallet does, answers the review on the emulated screen, and returns what the Account said. */
async function operate (accountId: string, type: Payload, body: Uint8Array, answer: 'approve' | 'reject'): Promise<{ readonly said: Operated, readonly screens: string[][] }> {
  const pending = asked('accountOperate', accountId, { scheme: SCHEME, path: PATH, payloadType: type, payload: ethPayload(type, body), context: {} })
  const screens = await review(nano.speculos, answer)
  const reply = await pending
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  return { said: reply.value as Operated, screens }
}

/** Bytes the seam handed back: a typed array, or the object a structured clone of one comes to. */
const bytesOf = (value: unknown): Uint8Array => value instanceof Uint8Array ? value : Uint8Array.from(Object.values(value as Record<string, number>))

/** The address the signature recovers to over the digest the wallet computes for the payload. */
async function signer (type: Payload, body: Uint8Array, said: Operated): Promise<string> {
  const digest = ethDigest(type, ethPayload(type, body))
  expect(digest).not.toBeNull()
  const signature = bytesOf(said.signature)
  expect(signature).toHaveLength(65)
  const hex = bytesToHex(signature)
  return await recoverAddress({ hash: `0x${bytesToHex(digest as Uint8Array)}`, signature: { r: `0x${hex.slice(0, 64)}`, s: `0x${hex.slice(64, 128)}`, yParity: Number(signature[64]) } })
}

suite(availability === true ? 'a Ledger Account over an emulated Nano X' : `skipped: ${availability}`, () => {
  beforeAll(async () => {
    nano = await plugEmulatedNanoX({ serial: 'SN-LEDGER' })
    // The site that connects to window.ethereum needs a node to read the chain from: the Helios package's row is off in a test launch, so the suite stands one.
    chain = await startSeriesChain()
    run = await launchLedgerSite({ env: { ORIVON_TEST_ETH_RPC: chain.url } })
    app = run.app
    await stubNativeDialogs(app)
  }, FIRST_RUN_MS)

  afterAll(async () => {
    await Promise.all(servers.map(async (server) => { await server.close() }))
    await run?.close().catch(() => {})
    await chain?.close().catch(() => {})
    await nano?.stop().catch(() => {})
    expect(await assertNoElectronSurvivors()).toEqual([])
  }, TEARDOWN_MS)

  it('answers the wallet from the host it started and has no account until one is added', async () => {
    const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', LEDGER_PRINCIPAL)
    expect(started, JSON.stringify(started)).toMatchObject({ ok: true })
    expect((await asked('accountTypes')).value).toEqual(['ledger'])
    expect(await accounts()).toEqual([])
  }, QA_TEST_TIMEOUT_MS)

  it('connects the device to the Account in its panel: the strip in the sheet is the approval, and the three steps are done', async () => {
    const { sheet, panel, n } = await openLedgerSheet(app)
    expect(await waitFor(async () => (await panel.locator('#problem').textContent()) === CONNECT_WORDS, 30_000)).toBe(true)
    await panel.click('#connect', { noWaitAfter: true, timeout: 15_000 })
    await sheet.waitForSelector('.cs-strip:not(.arming)', { timeout: 30_000 })
    expect(await sheet.locator('.cs-strip-line').textContent()).toContain('Nano X')
    await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
    expect(await waitFor(async () => (await panel.locator('#steps li').evaluateAll((items) => items.map((item) => item.className))).join() === 'done,done,todo', 30_000), await panel.locator('body').innerText()).toBe(true)
    expect(await panel.locator('#problem').textContent()).toBe('')
    expect(await hostCall('ledgerState')).toEqual({ step: 3, word: null, signing: false })
    await finishConfirm(app, n)
  }, QA_TEST_TIMEOUT_MS)

  it('adds the account at the first address from the Account\'s setup in orivon://settings/integrations, where the host\'s session and the USB grant are', async () => {
    const page = await openIntegrations(app, run.chrome, '/type/account')
    await page.locator('.irow', { hasText: 'Ledger' }).getByRole('button', { name: 'Set up: Ledger' }).click()
    const sheet = await waitConfirm(app, false)
    expect(await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
    const panel = await waitForPageAt(app, LEDGER_PANEL_URL)
    await panel.waitForLoadState('load')
    await panel.waitForSelector('#setup:not([hidden])', { timeout: 30_000 })
    await panel.click('#setup-connect', { noWaitAfter: true })
    // The device was approved for the Account already; asking for one again is the strip once more.
    if (await waitFor(async () => (await sheet.locator('.cs-strip').count()) > 0, 10_000)) {
      await sheet.waitForSelector('.cs-strip:not(.arming)', { timeout: 30_000 })
      await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
    }
    await panel.waitForSelector('#addresses label', { timeout: 60_000 })
    const addresses = await panel.locator('#addresses .address').allTextContents()
    expect(addresses).toHaveLength(5)
    expect(addresses[0]).toBe(SEED_ADDRESS)
    await panel.locator('#addresses input[type=radio]').first().check()
    await panel.click('#add')
    expect(await waitFor(async () => (await panel.locator('#setup-status').textContent()) === 'Added Ledger 0xDad7...6D8D.', 30_000)).toBe(true)
    await sheet.getByRole('button', { name: 'Close' }).click()
    expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
    expect(await waitFor(async () => (await accounts()).length === 1, 30_000)).toBe(true)
    expect(await accounts()).toEqual([expect.objectContaining({ label: 'Ledger 0xDad7...6D8D', state: 'ready' })])
    expect(await noNativeDialogs(app)).toEqual([])
  }, QA_TEST_TIMEOUT_MS)

  it('signs a personal message with both buttons on the device, and the signature is the seed\'s', async () => {
    const [account] = await accounts()
    const body = new TextEncoder().encode('Log in to the exchange')
    const { said, screens } = await operate(account?.id ?? '', 'eth-personal-message', body, 'approve')
    expect(screens.map((lines) => lines.join(' '))).toEqual(expect.arrayContaining([expect.stringContaining('Review message'), expect.stringContaining('Sign message')]))
    expect(said.ok, JSON.stringify(said)).toBe(true)
    expect(await signer('eth-personal-message', body, said)).toBe(SEED_ADDRESS)
    expect(await hostCall('ledgerState')).toEqual({ step: 3, word: null, signing: false })
  }, QA_TEST_TIMEOUT_MS)

  it('signs an EIP-1559 transaction after the device shows its recipient, amount and fee', async () => {
    const [account] = await accounts()
    const to = '0x3535353535353535353535353535353535353535'
    const body = Buffer.from(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 1, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, gas: 21_000n, to, value: 1_000_000_000_000_000n }).slice(2), 'hex')
    const { said, screens } = await operate(account?.id ?? '', 'eth-transaction', body, 'approve')
    const shown = screens.map((lines) => lines.join(' ')).join(' / ')
    expect(shown).toContain('Review transaction')
    expect(shown).toContain('0.001 ETH')
    expect(shown).toContain('0x35353535353535353')
    expect(shown).toContain('Sign transaction')
    expect(said.ok, JSON.stringify(said)).toBe(true)
    expect(await signer('eth-transaction', body, said)).toBe(SEED_ADDRESS)
  }, QA_TEST_TIMEOUT_MS)

  it('refuses when the person rejects on the device, and signs again right after', async () => {
    const [account] = await accounts()
    const body = new TextEncoder().encode('Log in to the exchange')
    const rejected = await operate(account?.id ?? '', 'eth-personal-message', body, 'reject')
    expect(rejected.said).toEqual({ ok: false, reason: 'rejected' })
    expect(rejected.screens.at(-1)).toEqual(['Reject message'])
    const again = await operate(account?.id ?? '', 'eth-personal-message', body, 'approve')
    expect(again.said.ok).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  }, QA_TEST_TIMEOUT_MS)

  it('answers a dApp\'s personal_sign through window.ethereum with 4001 when the person rejects it on the device', async () => {
    const server = await startAppServer()
    servers.push(server)
    const dapp: Dapp = { server, view: await visit(app, run.chrome, `${server.origin}/`) }

    const connecting = request(dapp, 'eth_requestAccounts')
    const question = await waitQuestion(app)
    // The Ledger is the Account that answers. Its list may come in after the question is drawn, and its row then joins the open question and the guard starts over: the case waits for the row.
    const ledger = question.locator('.q .q-option').filter({ hasText: 'Ledger' })
    await ledger.first().waitFor({ timeout: 30_000 })
    await question.waitForSelector('.q:not(.arming)')
    await ledger.first().click()
    await answerQuestion(app, 'Allow on this site')
    const connected = await connecting
    if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
    const [address] = connected.result as string[]
    expect(address?.toLowerCase()).toBe(SEED_ADDRESS.toLowerCase())

    const message = 'Log in to the exchange'
    const signing = request(dapp, 'personal_sign', [`0x${Buffer.from(message).toString('hex')}`, address])
    await allowOnThisSite(app)
    const sheet = await waitConfirm(app)
    expect((await readConfirm(sheet)).headline).toBe('Sign a message')
    await pressConfirm(sheet)
    const screens = await review(nano.speculos, 'reject')
    expect(screens.at(-1)).toEqual(['Reject message'])
    // The sheet stays with what went wrong until the person closes it, and the dApp is answered then.
    expect(await sheet.locator('.cs-failure').textContent({ timeout: 30_000 })).toContain('rejected')
    await sheet.locator('.cs-close').click({ timeout: 10_000 })
    expect(await signing).toEqual(refused(4001))
    expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  }, QA_TEST_TIMEOUT_MS * 2)
})
