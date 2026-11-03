// The Ledger Account fixture against a Nano X in software: Speculos running Ledger's Ethereum app 1.22.5 behind a virtual USB device with
// Ledger's ids (test/support/speculos/). The Account is installed from a site, the device is connected to it in its panel (the strip in the
// sheet is the approval), an account is added with the site's add page, and the wallet's own requests are answered by the real app: a personal
// message and an EIP-1559 transaction are signed with the buttons pressed on the emulated screen, the signatures recover to the address the
// seed gives, and a rejection on the device reaches the wallet as a refusal. The Ethereum app is built the first time (a few minutes).
// Opt-in: the spec skips, with the reason on the console, where Docker or /dev/uhid is missing; ORIVON_REQUIRE_SPECULOS=1 turns that into a failure.
// The seed's phrase is published with Speculos: nothing here is ever sent a coin.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ledger-account.test.ts
import { bytesToHex } from '@noble/hashes/utils.js'
import { recoverAddress, serializeTransaction } from 'viem'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { finishConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { SEED_ADDRESS, plugEmulatedNanoX, review, speculosAvailable } from '../support/speculos/speculos.ts'
import type { EmulatedNanoX } from '../support/speculos/speculos.ts'
import { ethDigest, ethPayload } from '../../src/wallet/sign-payloads/eth.js'
import { seam } from './channel-support.js'
import { LEDGER_ORIGIN, LEDGER_PRINCIPAL, launchLedgerSite, openLedgerSheet } from './ledger-account-support.js'
import type { PanelRun } from './panel-support.js'

const availability = await speculosAvailable()
if (availability !== true && process.env['ORIVON_REQUIRE_SPECULOS'] === '1') throw new Error(`Speculos is required but unavailable: ${availability}`)
if (availability !== true) console.warn(`[e2e-ledger-account] skipped: ${availability}`)
const suite = availability === true ? describe : describe.skip

const PATH = 'm/44\'/60\'/0\'/0/0'
const SCHEME = 'secp256k1-ecdsa'
const ADD_PAGE = `${LEDGER_ORIGIN}/add-account.html`
const CONNECT_WORDS = 'Connect your Ledger with its USB cable.'
/** The first build of the app, and the pull of the image, come before the first test. */
const FIRST_RUN_MS = 20 * 60_000

type Payload = 'eth-transaction' | 'eth-personal-message' | 'eth-typed-data'
interface Operated { readonly ok: boolean, readonly signature?: unknown, readonly reason?: string }
interface Listed { readonly id: string, readonly label: string, readonly state: string }

let nano: EmulatedNanoX
let run: PanelRun
let app: ElectronApplication

const hostCall = async <T>(name: string): Promise<T> => await seam<T>(app, 'call', LEDGER_PRINCIPAL, name)
/** What the standards router answers when the wallet asks the Ledger Account for `fn`. */
async function asked (fn: string, ...args: unknown[]): Promise<{ readonly ok: boolean, readonly value?: unknown, readonly code?: string }> {
  return await seam(app, 'routed', { code: 'ACCOUNT_0_1', fn, args, provider: LEDGER_PRINCIPAL, timeoutMs: 120_000 })
}
/** Runs `code` in the Account's hidden host page, where its own storage and `navigator.hid` are. */
async function inHost (code: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, arg) => {
    const host = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(arg.origin) && contents.getURL().endsWith('/host.html'))
    if (host === undefined) throw new Error('the Account\'s host page is not running')
    return await host.executeJavaScript(arg.code)
  }, { origin: LEDGER_ORIGIN, code })
}
/** What the add page does, in the host's own session: reads the key and address of the first path off the device and keeps the account. */
const SEED_HOST = `(async () => {
  const { accountStore, ledgerOpener } = await import('/host.js')
  const path = "m/44'/60'/0'/0/0"
  const { publicKey, address } = await (await ledgerOpener(navigator.hid)()).getAddress(path)
  return accountStore(localStorage).add({ path, address, publicKey })
})()`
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
    run = await launchLedgerSite()
    app = run.app
    await stubNativeDialogs(app)
  }, FIRST_RUN_MS)

  afterAll(async () => {
    await run?.close().catch(() => {})
    await nano?.stop().catch(() => {})
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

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

  it('adds the account at the first address with the add page\'s own code, run in the panel where the host\'s session and the USB grant are', async () => {
    const issues: string[] = []
    const { sheet, panel, n } = await openLedgerSheet(app)
    try {
      await panel.goto(ADD_PAGE)
      await panel.waitForLoadState('load')
      await panel.click('#connect', { noWaitAfter: true })
      if (await waitFor(async () => (await sheet.locator('.cs-strip').count()) > 0, 10_000)) {
        await sheet.waitForSelector('.cs-strip:not(.arming)', { timeout: 30_000 })
        await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
      }
      await panel.waitForSelector('#addresses:not([hidden])', { timeout: 60_000 })
      const addresses = await panel.locator('#addresses .address').allTextContents()
      expect(addresses).toHaveLength(5)
      expect(addresses[0]).toBe(SEED_ADDRESS)
      await panel.locator('#addresses input[type=radio]').first().check()
      await panel.click('#add')
      expect(await panel.locator('#status').textContent()).toMatch(/^Added Ledger 0xDad7\.\.\.6D8D\.$/)
    } catch (error) {
      issues.push(`the add page in the panel: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!(await waitFor(async () => (await accounts()).length === 1, 8_000))) {
      issues.push('the host lists no account after the page added one')
      console.warn(`[e2e-ledger-account] ${issues.join('; ')}`)
      await inHost(SEED_HOST)
    }
    await finishConfirm(app, n).catch(() => {})
    expect(issues).toEqual([])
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
})
