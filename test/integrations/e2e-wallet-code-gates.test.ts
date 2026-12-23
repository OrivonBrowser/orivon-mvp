// What a page gets from the wallet codes through orivon.use, from a real page in the real shell, whichever Account and Crypto answer them: ETH_0_1 and BTC_0_1 answered by the fixture Account
// (test/apps/integrations/test-account/) and the fixture Crypto of each coin (test/apps/integrations/eth-crypto-fixture/, test/apps/integrations/btc-crypto-fixture/), installed before any site
// connects, the Account holding the keys of a device the spec plays. A handle holds only the functions of the groups the person allowed, and `getAddresses` answers the address the Account keeps
// for the site, spelled by the Crypto, with no question. Every signature is asked again for the site that asked, with the facts the Crypto read of the bytes it will sign, and the Account is
// asked to sign only when the person confirms: Reject signs nothing and the Account is never asked. What the page gets is what the Crypto built from the Account's signature. The reading of
// a token approval, the Account's own key and the decoders of the wallet package are held by the package's specs (src/packages/wallet/e2e/e2e-wallet-codes.test.ts).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-code-gates.test.ts
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import type { ElectronApplication, Page } from 'playwright'
import { getAddress, parseTransaction, recoverMessageAddress, recoverTransactionAddress } from 'viem'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { encodeAddress } from '../../src/packages/coin-lib/btc/btc-address.js'
import { verifySimple } from '../../src/packages/coin-lib/btc/bip322.js'
import { publicKeyAt } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { noNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { BTC_CRYPTO_READ_BY, BTC_RECEIVE_PATH, FIXTURE_BTC_ADDRESS, FIXTURE_BTC_CHANGE, OUTSIDE_SCRIPT, btcAsked, btcDeviceSignsOne, btcPayment, inputIsSignedByKey } from './btc-crypto-support.js'
import { bytesOf, hexOf, openSite, runCode, useAnswersOnce } from './code-support.js'
import type { AppServer, CodeRun, CodeStep } from './code-support.js'
import { ETH_CRYPTO_READ_BY } from './eth-crypto-support.js'
import { FIXTURE_ACCOUNT_PRINCIPAL, FIXTURE_ADDRESS, launchFixtureWallet } from './fixture-wallet-support.js'
import { settledSheet } from './pay-sheet-support.js'
import { askedOne, deviceSignsOne } from './third-party-account-series-support.js'
import type { AccountRun } from './third-party-account-support.js'

const TOKEN = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const OUTSIDE_ADDRESS = encodeAddress(OUTSIDE_SCRIPT, 'mainnet') ?? ''

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  run = await launchFixtureWallet({ bitcoin: true, env: { ORIVON_TEST_ETH_RPC: rpc.url } })
  app = run.app
  chrome = run.chrome
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await rpc?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * A site holding `groups` of `code`, which asks for exactly those: asking for a group it was not given would draw the question. Its first ask is the wallet's answer (`useAnswersOnce`):
 * a page that asks while the browser reads its installed Accounts' first lists waits for that read and is given its handle.
 */
async function site (id: string, code: string, groups: readonly string[]): Promise<{ origin: string, server: AppServer, view: Page, groups: readonly string[] }> {
  const opened = await openSite(app, chrome, id, [{ code, groups }])
  servers.push(opened.site)
  expect(await useAnswersOnce(opened.site, opened.view, code, groups), `the wallet answers ${code}`).toBe(true)
  return { origin: opened.site.origin, server: opened.site, view: opened.view, groups }
}

type Sheet = Awaited<ReturnType<typeof readConfirm>>
type Where = Awaited<ReturnType<typeof site>>

/** The requests the Account was asked to sign for a coin, and the device that answers the next one: the keys it holds are the spec's, so the spec signs as the device would. */
const DEVICES: Record<string, { readonly asked: () => Promise<number>, readonly signs: (since: number) => Promise<unknown> }> = {
  ETH_0_1: { asked: async () => (await askedOne(app, FIXTURE_ACCOUNT_PRINCIPAL)).length, signs: async (since) => await deviceSignsOne(app, FIXTURE_ACCOUNT_PRINCIPAL, since) },
  BTC_0_1: { asked: async () => (await btcAsked(app, FIXTURE_ACCOUNT_PRINCIPAL)).length, signs: async (since) => await btcDeviceSignsOne(app, FIXTURE_ACCOUNT_PRINCIPAL, since) }
}

/**
 * Starts the page's calls, answers the sheet each of them draws as `answers` says (the device signs for each Confirm), and returns what the page came to with the sheets as read and how
 * many requests the Account was asked to sign.
 */
async function ask (where: Where, code: string, steps: readonly CodeStep[], answers: ReadonlyArray<'confirm' | 'reject'>): Promise<{ run: CodeRun, sheets: Sheet[], accountAsked: number }> {
  const device = DEVICES[code]
  if (device === undefined) throw new Error(`no device for ${code}`)
  const before = await device.asked()
  const pending = runCode(where.server, where.view, code, steps, { groups: where.groups })
  const sheets: Sheet[] = []
  for (const answer of answers) {
    const sheet = await waitConfirm(app)
    await settledSheet(sheet)
    sheets.push(await readConfirm(sheet))
    if (answer === 'confirm') {
      await pressConfirm(sheet)
      await device.signs(before + sheets.filter((_, at) => answers[at] === 'confirm').length - 1)
    } else {
      await pressReject(sheet)
    }
    expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  }
  // A Reject that reached the Account would show as a request a moment after the page's `denied`, so the count is read once that moment has passed.
  if (answers.includes('reject')) await delay(ABSENCE_SETTLE_MS)
  return { run: await pending, sheets, accountAsked: (await device.asked()) - before }
}

const text = (value: string): { $hex: string } => bytesOf(value)

it('[app:wallet-code-groups-gate-the-functions] hands a site only the functions of the groups it was given, and answers the address the Account keeps for it with no question, for Ethereum and for Bitcoin', async () => {
  const eth = await site('gates-eth-addresses', 'ETH_0_1', ['addresses'])
  const ethRun = await runCode(eth.server, eth.view, 'ETH_0_1', [{ fn: 'getAddresses' }, { fn: 'chainId' }, { fn: 'signMessage', args: [text('hi')] }], { groups: eth.groups })
  expect(ethRun.functions).toEqual(['getAddresses', 'chainId'])
  expect(ethRun.steps).toEqual([{ ok: true, value: [FIXTURE_ADDRESS] }, { ok: true, value: 1 }, { ok: false, code: 'absent' }])

  const btc = await site('gates-btc-addresses', 'BTC_0_1', ['addresses'])
  const btcRun = await runCode(btc.server, btc.view, 'BTC_0_1', [{ fn: 'getAddresses' }, { fn: 'signMessage', args: ['hi'] }, { fn: 'signTransaction', args: [{ $hex: hex.encode(btcPayment()) }] }], { groups: btc.groups })
  // The `addresses` group of BTC_0_1 is these three functions: the handle holds them and not one of the groups the site was not given (`sign`, `leaf-spend`, `leg-key`).
  expect([...btcRun.functions ?? []].sort()).toEqual(['buildTransaction', 'getAddressLists', 'getAddresses'])
  expect(btcRun.steps).toEqual([{ ok: true, value: [FIXTURE_BTC_ADDRESS] }, { ok: false, code: 'absent' }, { ok: false, code: 'absent' }])

  expect(await confirmGone(app)).toBe(true)
  expect(await DEVICES['ETH_0_1']?.asked()).toBe(0)
  expect(await DEVICES['BTC_0_1']?.asked()).toBe(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-code-sign-asks-on-the-asking-tab] draws a sheet naming the asking site for each Ethereum message and transaction, with the facts the installed Crypto read, signs after Confirm with the Account\'s key and asks the Account nothing after Reject', async () => {
  const where = await site('gates-eth-sign', 'ETH_0_1', ['addresses', 'sign'])
  const message = 'Log in to the exchange at 14:02'
  const confirmed = await ask(where, 'ETH_0_1', [{ fn: 'signMessage', args: [text(message)] }], ['confirm'])
  const [sheet] = confirmed.sheets
  expect(sheet?.asker).toContain(where.origin.replace('http://', ''))
  expect(sheet?.headline).toBe('Sign a message')
  expect(sheet?.asks).toBe('asks you to sign with your account')
  expect(sheet?.risk).toBe('Medium risk')
  expect(sheet?.readBy, 'the sheet names the installed Crypto that read the request').toMatch(ETH_CRYPTO_READ_BY)
  expect(sheet?.payloadRows).toEqual(['Asks you to: sign a message', `Message: ${message}`])
  expect(confirmed.accountAsked).toBe(1)
  const [signed] = confirmed.run.steps
  expect(signed?.ok).toBe(true)
  // The page's answer is the signature the Crypto built from the Account's: r, s and 27 or 28, a signature of the message by the Account's key.
  const recovered = await recoverMessageAddress({ message, signature: `0x${hexOf((signed as { value: unknown }).value)}` })
  expect(recovered).toBe(FIXTURE_ADDRESS)

  const refused = await ask(where, 'ETH_0_1', [{ fn: 'signMessage', args: [text(message)] }], ['reject'])
  expect(refused.run.steps).toEqual([{ ok: false, code: 'denied' }])
  expect(refused.sheets).toHaveLength(1)
  expect(refused.accountAsked, 'Reject asks the Account to sign nothing').toBe(0)

  // A transaction is read from its own bytes by the Crypto, whatever the page says of it, and the page gets the transaction the Account signed.
  const to = '0x3535353535353535353535353535353535353535'
  const transaction = { to, data: { $hex: '' }, value: '0x10', nonce: 3, gas: 21_000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }
  const sent = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction] }], ['confirm'])
  expect(sent.sheets[0]?.headline).toBe('Send a transaction')
  expect(sent.sheets[0]?.asks).toBe('asks you to sign with your account')
  expect(sent.sheets[0]?.risk, 'the risk the Crypto stated').toBe('Medium risk')
  expect(sent.sheets[0]?.readBy).toMatch(ETH_CRYPTO_READ_BY)
  expect(sent.sheets[0]?.payloadRows).toEqual(['Asks you to: sign a transaction', 'Chain: 1', 'Nonce: 3', `To: ${getAddress(to)}`, 'Value (wei): 16'])
  expect(sent.accountAsked).toBe(1)
  const raw = `0x${hexOf((sent.run.steps[0] as { value: unknown }).value)}` as `0x${string}`
  expect(parseTransaction(raw)).toMatchObject({ type: 'eip1559', chainId: 1, nonce: 3, gas: 21_000n, value: 16n, maxFeePerGas: 0x77359400n, maxPriorityFeePerGas: 0x3b9aca00n })
  expect(await recoverTransactionAddress({ serializedTransaction: raw as never })).toBe(FIXTURE_ADDRESS)

  const declined = await ask(where, 'ETH_0_1', [{ fn: 'signTransaction', args: [{ ...transaction, to: TOKEN }] }], ['reject'])
  expect(declined.run.steps).toEqual([{ ok: false, code: 'denied' }])
  expect(declined.accountAsked).toBe(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-code-sign-asks-on-the-asking-tab] draws a sheet for each Bitcoin payment and message, with the facts the installed Crypto read, gives the page what the Crypto built from the Account\'s answer and asks the Account nothing after Reject', async () => {
  const where = await site('gates-btc-sign', 'BTC_0_1', ['addresses', 'sign'])
  const psbt = btcPayment()
  const paid = await ask(where, 'BTC_0_1', [{ fn: 'signTransaction', args: [{ $hex: hex.encode(psbt) }] }], ['confirm'])
  const [sheet] = paid.sheets
  expect(sheet?.asker).toContain(where.origin.replace('http://', ''))
  expect(sheet?.headline).toBe('Send 90000 sats')
  expect(sheet?.asks).toBe('asks you to sign with your account')
  expect(sheet?.risk, 'the risk the Crypto stated').toBe('Medium risk')
  expect(sheet?.readBy, 'the sheet names the installed Crypto that read the request').toMatch(BTC_CRYPTO_READ_BY)
  expect(sheet?.payloadRows).toEqual(['Asks you to: sign a Bitcoin payment', `Pays: 90000 sats to ${OUTSIDE_ADDRESS}`, `Back to you: 9000 sats to ${FIXTURE_BTC_CHANGE}`, 'Fee: 1000 sats'])
  expect(paid.accountAsked).toBe(1)
  const asked = (await btcAsked(app, FIXTURE_ACCOUNT_PRINCIPAL))[0]
  expect(asked).toMatchObject({ path: BTC_RECEIVE_PATH, payloadType: 'btc-psbt', context: { chain: 'bitcoin', network: 'mainnet' } })
  // The Account was asked for the payment the page sent, and the page's answer is the Crypto's: the Account's signed PSBT and the transaction its witness makes.
  expect(Transaction.fromPSBT(hex.decode(asked?.payload ?? '')).getOutput(0).amount).toBe(90_000n)
  const done = paid.run.steps[0] as { ok: boolean, value: { txHex: string | null, psbt: { $hex: string } } }
  expect(done.ok, JSON.stringify(paid.run.steps)).toBe(true)
  const tx = Transaction.fromRaw(Buffer.from(done.value.txHex ?? '', 'hex'), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
  expect([tx.getOutput(0).amount, tx.getOutput(1).amount]).toEqual([90_000n, 9_000n])
  expect(tx.getInput(0).finalScriptWitness?.length).toBe(2)
  // The signature in the witness is the Account's: it verifies, under the receive key, over the digest this transaction defines for the coin of 100,000 sats that the PSBT spends.
  expect(inputIsSignedByKey(Buffer.from(done.value.txHex ?? '', 'hex'), 0, 100_000n, publicKeyAt(BTC_RECEIVE_PATH))).toBe(true)
  expect(Transaction.fromPSBT(hex.decode(done.value.psbt.$hex)).getInput(0).finalScriptWitness?.length).toBe(2)

  const message = 'I own this address'
  const signed = await ask(where, 'BTC_0_1', [{ fn: 'signMessage', args: [message] }], ['confirm'])
  expect(signed.sheets[0]?.headline).toBe('Sign a message')
  expect(signed.sheets[0]?.risk).toBe('Medium risk')
  expect(signed.sheets[0]?.payloadRows).toEqual(['Asks you to: sign a message', `Address: ${FIXTURE_BTC_ADDRESS}`, `Message: ${message}`])
  const proof = (signed.run.steps[0] as { ok: boolean, value: string })
  expect(proof.ok).toBe(true)
  expect(verifySimple(FIXTURE_BTC_ADDRESS, new TextEncoder().encode(message), Buffer.from(proof.value, 'base64'))).toBe(true)

  for (const step of [{ fn: 'signTransaction', args: [{ $hex: hex.encode(psbt) }] }, { fn: 'signMessage', args: [message] }] satisfies CodeStep[]) {
    const refused = await ask(where, 'BTC_0_1', [step], ['reject'])
    expect(refused.run.steps, step.fn).toEqual([{ ok: false, code: 'denied' }])
    expect(refused.accountAsked, `Reject asks the Account to sign nothing for ${step.fn}`).toBe(0)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
