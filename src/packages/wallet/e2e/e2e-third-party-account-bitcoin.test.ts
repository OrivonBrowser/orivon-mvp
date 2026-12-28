// An installed Account signs a Bitcoin payment, in the real shell. The Account holds its keys on a device of its own (the fixture is given the
// device's public keys, and the spec plays the device); the browser's wallet builds the request, shows the payment on its own sheet, asks the
// Account for the signature and judges the answer by the rules of a Bitcoin transaction before the sheet closes. An answer that signs the payment
// the page sent is written into that payment and given to the page. An answer the wallet judged and refused is the Account's lie: it is shown in
// words and counted against the Account, whether it signs another payment, signs this one under a hash type the wallet does not sign, or carries the
// high half of S. A request the wallet cannot judge says nothing of the answer: the page gets the generic words and no Account is counted against. A payment that names a hash type the wallet signs none of, on an input it has a key origin to sign by, is refused before any sheet: the Account is asked for nothing.
// The last test sends the signed transaction to a real chain and has it mined: opt-in, with the devnets (ORIVON_DEVNETS=1).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-third-party-account-bitcoin.test.ts
import { hex } from '@scure/base'
import { SigHash, Transaction } from '@scure/btc-signer'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createEsploraClient } from '../../nodes/integration/esplora/client.js'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { skipReason } from '../../../../test/support/devnets/anvil.js'
import { startBitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun } from '../../../../test/integrations/code-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import { BITCOIN_ORIGIN, BITCOIN_PRINCIPAL, accountState, installFrom, launchAccountRig } from '../../../../test/integrations/third-party-account-support.js'
import type { AccountRun } from '../../../../test/integrations/third-party-account-support.js'
import { btcAnswerWith, btcAsked, btcWaitAsked, inputIsSignedByKey } from '../../../../test/integrations/btc-crypto-support.js'
import type { BtcAskedToSign } from '../../../../test/integrations/btc-crypto-support.js'
import { CHANGE_SCRIPT, RECEIVE_KEY, RECEIVE_SCRIPT, addressOf, deviceSigns, deviceSignsAwry, giveKeys, madeUpCoin, paymentOf, withFirstInputHashType, withFirstOutputChanged, withoutFirstInputOrigin } from './third-party-account-bitcoin-support.js'

const CODE = 'BTC_0_1'
const GROUPS = ['addresses', 'sign']
const OUTSIDE = hex.decode('0014' + '11'.repeat(20))
/** The words a page's sheet gives for an answer the Crypto says is not of the key, and for one it did not take without saying the Account is at fault. */
const BAD_SIGNATURE_WORDS = 'Orivon Bitcoin (as it names itself) says the signature does not match the key of your account.'
const NOT_TAKEN_WORDS = 'Orivon Bitcoin (as it names itself) did not take the answer of your account, so nothing was signed.'
/** What the main process logs when the Account is counted against: the integration and the reason the wallet gives it. */
const STRIKE_LINE = `[integration-host] ${BITCOIN_PRINCIPAL}: answered a signature that does not match its key`
/** What it logs when a Crypto says the answer is not the Account's: either may be the one at fault. */
const SAID_LINE = 'a Crypto says an Account\'s answer is not of its key'
/** What it logs when a Crypto refuses an answer without saying the Account is at fault: it could not be judged. */
const REFUSED_ANSWER_LINE = 'a Crypto refused an Account\'s answer, so nothing was signed'
/** What it logs when a Crypto refuses a request before any sheet, and the Crypto's own words for it, under the name it gives itself. */
const REFUSED_REQUEST_LINE = 'a Crypto refused a request before any sheet, in words of its own'
const HASH_TYPE_WORDS = 'Orivon Bitcoin (as it names itself): An input to sign names a hash type this wallet does not sign.'
const DEVNETS = skipReason()
if (DEVNETS !== undefined) console.log(`[devnets] the regtest test of e2e-third-party-account-bitcoin is skipped: ${DEVNETS}`)

const servers: AppServer[] = []
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  run = await launchAccountRig({ bitcoin: true })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Site { readonly server: AppServer, readonly view: Page }

/** The lines of the main process that say `text`. */
const logged = (text: string): string[] => mainOutput(app).split('\n').filter((line) => line.includes(text))

/** The times the Account has been counted against for an answer that does not match its key. */
const strikes = (): number => logged(STRIKE_LINE).length

/** A loopback Web3site holding nothing, opened in the tab in front, so that its first wallet call is asked. */
async function newSite (id: string): Promise<Site> {
  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, id)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** The page's `orivon.use` of the code and the steps called on its handle, started now and settled when the person and the Account have answered. */
const start = (site: Site, steps: Parameters<typeof runCode>[3]): Promise<CodeRun> => runCode(site.server, site.view, CODE, steps, { groups: GROUPS })

/** The site's first call, answered with the Account at `at` of the question's list and Allow on this site; the address it was given. */
async function connect (site: Site, at: number): Promise<string> {
  const pending = start(site, [{ fn: 'getAddresses' }])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const names = await panel.locator('.q .q-option .q-option-message').allTextContents()
  expect(names, 'the Account that holds Bitcoin keys is one of those that could answer').toContain('Fixture Keys')
  await panel.locator('.q .q-option').nth(at).click()
  await answerQuestion(app, 'Allow on this site')
  const given = (await pending).steps[0] as { value: string[] }
  return given.value[0] ?? ''
}

/** Opens a site, has it answered by the installed Account, and starts the signing of a payment of 90,000 sats from a coin of 100,000. */
async function startPayment (id: string, pay: { address?: string, script?: Uint8Array }, coin = madeUpCoin(100_000n), alter: (psbt: Uint8Array) => Uint8Array = (psbt) => psbt): Promise<{ site: Site, signing: Promise<CodeRun>, psbt: Uint8Array }> {
  const site = await newSite(id)
  expect(await connect(site, 1)).toBe(addressOf(RECEIVE_SCRIPT))
  const psbt = alter(paymentOf(coin, { ...pay, amount: 90_000n }, 9_000n, pay.address === undefined ? 'mainnet' : 'regtest'))
  return { site, psbt, signing: start(site, [{ fn: 'signTransaction', args: [{ $hex: hex.encode(psbt) }] }]) }
}

it('installs an Account that holds Bitcoin keys, and is asked which Account answers a site that wants Bitcoin addresses, the default first', async () => {
  const installed = await installFrom(app, BITCOIN_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await accountState(app, BITCOIN_PRINCIPAL)
  await giveKeys(app, BITCOIN_PRINCIPAL)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:btc-0-1-signs-with-an-installed-account] shows the payment, asks the installed Account to sign it, and gives the page the payment signed by the Account\'s key', async () => {
  const { signing, psbt } = await startPayment('btc-account-signs', { script: OUTSIDE })
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain('0.0009 BTC')
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain('0.00009 BTC comes back to you')
  await pressConfirm(sheet)

  const asked = await btcWaitAsked(app, BITCOIN_PRINCIPAL, 1)
  expect(asked.payloadType).toBe('btc-psbt')
  expect(asked.path).toBe("m/84'/0'/0'/0/0")
  // The Account was asked for the payment the page sent, and the answer is the device's signature of exactly that.
  expect(Transaction.fromPSBT(hex.decode(asked.payload)).getOutput(0).amount).toBe(90_000n)
  expect(Transaction.fromPSBT(hex.decode(asked.payload)).getOutput(1).script).toEqual(CHANGE_SCRIPT)
  await btcAnswerWith(app, BITCOIN_PRINCIPAL, deviceSigns(asked, hex.decode(asked.payload)))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)

  const done = await signing
  const signed = (done.steps[0] as { ok: boolean, value: { txHex: string | null, psbt: { $hex: string } } })
  expect(signed.ok, JSON.stringify(done.steps)).toBe(true)
  expect(signed.value.txHex).toMatch(/^[0-9a-f]+$/)
  const raw = hex.decode(signed.value.txHex ?? '')
  const tx = Transaction.fromRaw(raw, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
  // What the page is given is the page's own payment: the same outputs, with one witness that the receive key made over it.
  expect([tx.getOutput(0).amount, tx.getOutput(1).amount]).toEqual([90_000n, 9_000n])
  expect(tx.getOutput(0).script).toEqual(OUTSIDE)
  expect(inputIsSignedByKey(raw, 0, 100_000n, RECEIVE_KEY)).toBe(true)
  expect(Transaction.fromPSBT(psbt).getInput(0).txid).toEqual(tx.getInput(0).txid)
  expect(await btcAsked(app, BITCOIN_PRINCIPAL)).toHaveLength(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** The Account's host is asked to sign the next payment once the person confirms it: the sheet is confirmed and the request that came is returned. */
async function confirmAndRead (sheet: Page): Promise<BtcAskedToSign> {
  const next = (await btcAsked(app, BITCOIN_PRINCIPAL)).length + 1
  await pressConfirm(sheet)
  return await btcWaitAsked(app, BITCOIN_PRINCIPAL, next)
}

/** The words the sheet gives once the answer was refused, with the sheet closed and the page's answer read: the page is given nothing and is told only that the call is unavailable. */
async function refusalWords (sheet: Page, signing: Promise<CodeRun>): Promise<string> {
  const failure = await sheet.locator('.cs-failure').textContent({ timeout: 15_000 })
  await sheet.locator('.cs-close').click({ timeout: 2_000 }).catch(() => {})
  expect((await signing).steps).toEqual([{ ok: false, code: 'unavailable' }])
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  return failure ?? ''
}

it('[app:btc-0-1-refuses-a-payment-naming-a-hash-type-it-never-signs-before-the-sheet] refuses the payment before any sheet, asks the Account for nothing and counts none against, when an input of the person\'s names a hash type the wallet signs none of', async () => {
  const before = strikes()
  const judged = logged(REFUSED_ANSWER_LINE).length
  const asked = (await btcAsked(app, BITCOIN_PRINCIPAL)).length
  const { signing } = await startPayment('btc-account-refused-hash-type', { script: OUTSIDE }, madeUpCoin(100_000n), (psbt) => withFirstInputHashType(psbt, SigHash.NONE))
  // The call ends on its own: a sheet would wait for the person, and none is drawn.
  expect((await signing).steps).toEqual([{ ok: false, code: 'unavailable' }])
  expect(await confirmGone(app)).toBe(true)
  expect(await btcAsked(app, BITCOIN_PRINCIPAL), 'the device is asked for no signature').toHaveLength(asked)
  expect(logged(REFUSED_REQUEST_LINE)).toHaveLength(1)
  expect(logged(HASH_TYPE_WORDS), 'the log holds why, in the words of the Crypto and under its name').toHaveLength(1)
  expect(logged(REFUSED_ANSWER_LINE), 'the request is refused, not judged').toHaveLength(judged)
  expect(strikes()).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:btc-0-1-counts-no-account-against-a-payment-it-cannot-judge] names the Crypto that did not take the answer and counts no Account against, though the Account signs the payment as it was asked, when the payment names a hash type the wallet signs none of on an input it has no key origin to sign by', async () => {
  const before = strikes()
  const said = logged(SAID_LINE).length
  const { signing } = await startPayment('btc-account-unjudged', { script: OUTSIDE }, madeUpCoin(100_000n), (psbt) => withoutFirstInputOrigin(withFirstInputHashType(psbt, SigHash.NONE)))
  const sheet = await waitConfirm(app)
  const asked = await confirmAndRead(sheet)
  expect(Transaction.fromPSBT(hex.decode(asked.payload)).getInput(0).sighashType, 'the device is asked for the payment as the page sent it').toBe(SigHash.NONE)
  await btcAnswerWith(app, BITCOIN_PRINCIPAL, deviceSignsAwry(hex.decode(asked.payload), { hashType: SigHash.NONE }))
  const words = await refusalWords(sheet, signing)
  expect(words).toContain(NOT_TAKEN_WORDS)
  expect(words).not.toContain('does not match its key')
  // The line that says the answer was refused is the end of the judging: a strike, when there is one, is logged before it.
  expect(await waitFor(() => logged(REFUSED_ANSWER_LINE).length > 0, 10_000), 'the wallet logged that the answer was refused').toBe(true)
  expect(logged(SAID_LINE), 'nothing says the Account is at fault').toHaveLength(said)
  expect(strikes()).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:btc-0-1-refuses-an-installed-account-that-signs-another-payment] shows the words, gives the page nothing and counts nobody when the Account answers a payment with an output changed', async () => {
  const before = strikes()
  const { signing } = await startPayment('btc-account-lies', { script: OUTSIDE })
  const sheet = await waitConfirm(app)
  const asked = await confirmAndRead(sheet)
  // The device is shown another payment, and signs it: the signature is the device's own, over a transaction the page never sent.
  const other = withFirstOutputChanged(hex.decode(asked.payload), 99_000n)
  await btcAnswerWith(app, BITCOIN_PRINCIPAL, deviceSigns(asked, other))
  expect(await refusalWords(sheet, signing)).toContain(BAD_SIGNATURE_WORDS)
  // The line is the end of the judging: a strike, when there is one, is logged before it.
  expect(await waitFor(() => logged(SAID_LINE).length > 0, 10_000), 'the wallet logged whose word it is').toBe(true)
  expect(strikes()).toBe(before)
}, QA_TEST_TIMEOUT_MS)

const SIGNED_WRONGLY = [
  { how: 'under a hash type the wallet does not sign', way: { hashType: SigHash.ALL_ANYONECANPAY }, reason: 'sighash' },
  { how: 'with the high half of S', way: { high: true }, reason: 'form' }
] as const

it('[app:btc-0-1-refuses-an-installed-account-that-signs-the-payment-wrongly] shows the words, gives the page nothing and counts nobody when the Account signs the very payment the person confirmed under another hash type or with the high half of S', async () => {
  for (const lie of SIGNED_WRONGLY) {
    const before = strikes()
    const said = logged(SAID_LINE).length
    const { signing } = await startPayment(`btc-account-signs-${lie.reason}`, { script: OUTSIDE })
    const sheet = await waitConfirm(app)
    const asked = await confirmAndRead(sheet)
    // The transaction is the page's own and the signature is the device's, made over it: only how it was made is not what the wallet takes.
    const payload = hex.decode(asked.payload)
    expect(Transaction.fromPSBT(payload).getOutput(0).amount, `the device is asked for the page's payment, ${lie.how}`).toBe(90_000n)
    await btcAnswerWith(app, BITCOIN_PRINCIPAL, deviceSignsAwry(payload, lie.way))
    expect(await refusalWords(sheet, signing), lie.how).toContain(BAD_SIGNATURE_WORDS)
    expect(await waitFor(() => logged(SAID_LINE).length > said, 10_000), lie.how).toBe(true)
    expect(strikes(), lie.how).toBe(before)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it.skipIf(DEVNETS !== undefined)('is mined: the transaction an installed Account signed is accepted by a Bitcoin node and confirmed in a block', async () => {
  const net: BitcoindEsplora = await startBitcoindEsplora()
  try {
    const esplora = createEsploraClient({ fetch: async (url, init) => await fetch(url, init), endpoints: [net.api] })
    await net.mine(101)
    const funded = await net.fund(addressOf(RECEIVE_SCRIPT, 'regtest'), 100_000)
    await net.mine(1)
    const raw = await esplora.txHex(funded)
    expect(raw).not.toBeNull()
    const paid = Transaction.fromRaw(raw as Uint8Array)
    const index = [...Array(paid.outputsLength).keys()].find((at) => hex.encode(paid.getOutput(at).script ?? new Uint8Array()) === hex.encode(RECEIVE_SCRIPT))
    expect(index, 'the node paid the Account\'s address').toBeDefined()
    const coin = { txid: funded, index: index as number, raw: raw as Uint8Array, amount: BigInt(paid.getOutput(index as number).amount ?? 0n) }
    const payee = await net.cli('getnewaddress', '', 'bech32')

    const { signing } = await startPayment('btc-account-mined', { address: payee }, { ...coin, amount: 100_000n })
    const asked = await confirmAndRead(await waitConfirm(app))
    await btcAnswerWith(app, BITCOIN_PRINCIPAL, deviceSigns(asked, hex.decode(asked.payload)))
    const signed = (await signing).steps[0] as { ok: boolean, value: { txHex: string } }
    expect(signed.ok).toBe(true)

    const txid = await esplora.broadcast(hex.decode(signed.value.txHex))
    await net.mine(1)
    expect(await esplora.tx(txid)).toMatchObject({ confirmed: true })
    expect(Number(await net.cli('getreceivedbyaddress', payee))).toBeCloseTo(0.0009, 8)
  } finally {
    await net.stop()
  }
}, 600_000)
