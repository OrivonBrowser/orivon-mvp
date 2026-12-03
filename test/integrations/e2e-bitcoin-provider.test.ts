// `window.OrivonProviders.BitcoinProvider` and its `window.btc_providers` entry (WBIP-004), from a real page in the real shell. The
// provider is a compatibility shim over the Bitcoin codes: it is listed in an ordinary tab's top frame before the page's first script
// runs and in no frame below it; connecting asks the ordinary code question for the payment and the ordinals address, a PSBT or a
// message draws the confirm sheet, and only the inputs the page named, of the address the page was given, are signed. The Account holds
// the published BIP-39 test phrase, and the chain is an Esplora fixture on loopback.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-bitcoin-provider.test.ts
import { base64, hex } from '@scure/base'
import { SigHash, Transaction } from '@scure/btc-signer'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { xOnlyOf } from '../../src/wallet/btc/btc-address.js'
import { BIP84, BIP86, buildPsbt, funding, MASTER_FINGERPRINT, ownAddress, ownScript, PHRASE, publicKeyAt } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { BROADCAST_TXID, startEsploraFixture } from '../support/esplora-fixture.js'
import type { EsploraFixture } from '../support/esplora-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { allowOnThisSite, refused, request } from './bitcoin-support.js'
import type { Dapp } from './bitcoin-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const PAYMENT = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const ORDINALS = ownAddress(BIP86(0), 'p2tr')
const PAYMENT_KEY = hex.encode(publicKeyAt(BIP84(0)))
const ORDINALS_KEY = hex.encode(xOnlyOf(publicKeyAt(BIP86(0))) ?? new Uint8Array())
const OUTSIDE = hex.decode('0014' + '11'.repeat(20))
const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const MERCHANT_SCRIPT = '0014751e76e8199196d454941c45d1b3a323f1433bd6'
const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

/** The coin the Account holds: 100,000 sats at its first receive address, confirmed. */
const COIN = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n }], 1)
const spend = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT }
const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }
/** A Taproot coin that is not the person's: no key of the wallet is listed for it, and the page left its previous transaction out. */
const FOREIGN_SCRIPT = ownScript(BIP86(40), 'p2tr')
const FOREIGN_FUNDING = funding([{ script: FOREIGN_SCRIPT, amount: 50_000n }], 2)
const foreign = { script: FOREIGN_SCRIPT, amount: 50_000n, kind: 'p2tr' as const }
const mixedPsbt = (second: Parameters<typeof buildPsbt>[0][number]): string => base64.encode(buildPsbt([spend, second], [{ script: OUTSIDE, amount: 140_000n }, change]).bytes)
const psbtOf = (inputs: Parameters<typeof buildPsbt>[0]): string => base64.encode(buildPsbt(inputs, [{ script: OUTSIDE, amount: 90_000n }, change]).bytes)

let app: ElectronApplication
let chrome: Page
let esplora: EsploraFixture
const servers: AppServer[] = []

beforeAll(async () => {
  esplora = await startEsploraFixture({ coins: [
    { address: PAYMENT, txid: COIN.txid, hex: hex.encode(COIN.raw), sats: 100_000 },
    { address: ownAddress(BIP86(40), 'p2tr'), txid: FOREIGN_FUNDING.txid, hex: hex.encode(FOREIGN_FUNDING.raw), sats: 50_000 }
  ] })
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ESPLORA_URL: `http://127.0.0.1:${String(esplora.port)}` } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await esplora.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's very first script: it records what it finds the way a sats-connect dApp looks, the moment it runs. */
const FIRST_SCRIPT = `
const listed = window.btc_providers
const own = Object.getOwnPropertyDescriptor(window, 'btc_providers')
const entry = Array.isArray(listed) ? listed.find((item) => item.name === 'Orivon') : undefined
const provider = entry === undefined ? undefined : entry.id.split('.').reduce((found, part) => found === undefined ? undefined : found[part], window)
window.__first = {
  listed: Array.isArray(listed),
  writable: own?.writable,
  configurable: own?.configurable,
  entry: entry === undefined ? null : { id: entry.id, name: entry.name, icon: entry.icon.slice(0, 26), frozen: Object.isFrozen(entry) },
  methods: provider === undefined ? [] : ['request', 'addListener'].filter((name) => typeof provider[name] === 'function')
}
`

async function dapp (): Promise<Dapp> {
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><script src="/first.js"></script><body><iframe src="/frame.html" id="below"></iframe></body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT },
    '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' }
  })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

const BOTH = { purposes: ['payment', 'ordinals'] }
const ADDRESSES = [
  { address: PAYMENT, publicKey: PAYMENT_KEY, purpose: 'payment', addressType: 'p2wpkh', walletType: 'software' },
  { address: ORDINALS, publicKey: ORDINALS_KEY, purpose: 'ordinals', addressType: 'p2tr', walletType: 'software' }
]

/** Connects the page through the ordinary question and returns the words of that question. */
async function connect (where: Dapp): Promise<Awaited<ReturnType<typeof readQuestion>>> {
  const pending = request(where, 'getAddresses', BOTH)
  const said = await allowOnThisSite(app)
  expect(await pending).toMatchObject({ ok: true, result: { addresses: ADDRESSES } })
  return said
}

const broadcasts = (): string[] => esplora.requests.filter((item) => item.method === 'POST' && item.url === '/tx').map((item) => item.body ?? '')

/** Whether each input of the PSBT an answer carries is signed. */
function signedInputs (answer: { result: unknown }): boolean[] {
  const tx = Transaction.fromPSBT(base64.decode((answer.result as { psbt: string }).psbt), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  return Array.from({ length: tx.inputsLength }, (_, at) => {
    const input = tx.getInput(at)
    return (input.partialSig?.length ?? 0) > 0 || input.finalScriptWitness !== undefined
  })
}

it('[app:bitcoin-provider-announces-orivon] lists Orivon in window.btc_providers before the first script runs, with a provider the library finds by its id', async () => {
  const { view } = await dapp()

  const first = await view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({
    listed: true, writable: true, configurable: true,
    entry: { id: 'OrivonProviders.BitcoinProvider', name: 'Orivon', icon: 'data:image/svg+xml;base64,', frozen: true },
    methods: ['request', 'addListener']
  })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:bitcoin-provider-announces-orivon] gives a frame below the top frame no provider and no list', async () => {
  const { view } = await dapp()

  const below = await view.evaluate(() => {
    const frame = document.getElementById('below') as HTMLIFrameElement
    const inner = frame.contentWindow as unknown as { btc_providers?: unknown, OrivonProviders?: unknown, orivon?: unknown }
    return { list: typeof inner.btc_providers, provider: typeof inner.OrivonProviders, orivon: typeof inner.orivon }
  })
  expect(below).toEqual({ list: 'undefined', provider: 'undefined', orivon: 'undefined' })
}, QA_TEST_TIMEOUT_MS)

it('[app:bitcoin-provider-get-addresses-asks-to-connect] answers getInfo with no connection, never starts a connect for a read or a signature, asks once for getAddresses and answers the payment and ordinals addresses', async () => {
  const where = await dapp()

  expect(await request(where, 'getInfo')).toMatchObject({ ok: true, result: { version: '1.5.0', platform: 'web', name: 'Orivon' } })
  expect(await request(where, 'getBalance')).toEqual(refused(-32002))
  expect(await request(where, 'signMessage', { address: PAYMENT, message: 'hi' })).toEqual(refused(-32002))
  expect(await request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [0] } })).toEqual(refused(-32002))
  expect(await request(where, 'getAddresses', { purposes: ['stacks'] })).toEqual(refused(-32602))
  expect(await questionGone(app)).toBe(true)

  const declined = request(where, 'getAddresses', BOTH)
  const said = await readQuestion(await waitQuestion(app))
  expect(said.origin).toContain(new URL(where.server.origin).host)
  expect(said.facts.filter((fact) => fact.includes(' address: ')).map((fact) => fact.slice(0, fact.indexOf(':')))).toEqual(['Payment address', 'Ordinals address'])
  expect(said.facts.join(' ')).toContain(`${PAYMENT.slice(0, 8)}…${PAYMENT.slice(-6)}`)
  expect(said.facts.join(' ')).toContain(`${ORDINALS.slice(0, 8)}…${ORDINALS.slice(-6)}`)
  await answerQuestion(app, 'Not now')
  expect(await declined).toEqual(refused(-32000))
  expect(await request(where, 'getAddresses', BOTH)).toEqual(refused(-32000))
  expect(await questionGone(app)).toBe(true)

  const fresh = await dapp()
  await connect(fresh)
  expect(await request(fresh, 'getAddresses', { purposes: ['ordinals'] })).toMatchObject({ ok: true, result: { addresses: [ADDRESSES[1]] } })
  expect(await request(fresh, 'getAccounts', BOTH)).toEqual({ ok: true, result: ADDRESSES })
  expect(await request(fresh, 'wallet_connect')).toMatchObject({ ok: true, result: { id: PAYMENT, addresses: ADDRESSES, walletType: 'software' } })
  expect(await request(fresh, 'getBalance')).toEqual({ ok: true, result: { confirmed: '100000', unconfirmed: '0', total: '100000' } })
  expect(await questionGone(app)).toBe(true)

  expect(await request(fresh, 'wallet_disconnect')).toEqual({ ok: true, result: null })
  expect(await request(fresh, 'getBalance')).toEqual(refused(-32002))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-unknown-method-not-supported] answers -32601 to the methods it does not serve, without a question or a sheet', async () => {
  const where = await dapp()
  for (const method of ['runes_getBalance', 'runes_transfer', 'ord_getInscriptions', 'stx_getAddresses', 'getInscriptions', 'signMultipleTransactions', 'wallet_getAccount', 'somethingElse']) {
    expect(await request(where, method, {}), method).toEqual(refused(-32601))
  }
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:bitcoin-provider-sign-psbt-confirms] signs only the named input of the address the page was given, after the sign question and a Confirm, and nothing after Reject', async () => {
  const where = await dapp()
  await connect(where)
  const sent = broadcasts().length

  const signing = request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [0] } })
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(new URL(where.server.origin).host)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.asker).toContain(new URL(where.server.origin).host)
  expect(`${read.headline} ${read.payloadRows.join(' ')}`).toContain('0.0009 BTC')
  await pressConfirm(sheet)
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(signedInputs(signed as { result: unknown })).toEqual([true])
  expect(broadcasts()).toHaveLength(sent)

  const rejected = request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [0] } })
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual(refused(-32000))
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-confirms] refuses an input of an address the page was not given before any question, and leaves a second input of the person\'s that the page did not name unsigned', async () => {
  const where = await dapp()
  await connect(where)
  const hidden = { script: ownScript(BIP84(1), 'p2wpkh'), amount: 1_000n, path: BIP84(1), fingerprint: MASTER_FINGERPRINT, proof: true }
  const other = ownAddress(BIP84(1), 'p2wpkh')

  expect(await request(where, 'signPsbt', { psbt: psbtOf([hidden]), signInputs: { [other]: [0] } })).toEqual(refused(-32002))
  expect(await request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [3] } })).toEqual(refused(-32602))
  expect(await request(where, 'signPsbt', { psbt: psbtOf([spend, hidden]), signInputs: { [PAYMENT]: [0] }, broadcast: true })).toEqual(refused(-32602))
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)

  const signing = request(where, 'signPsbt', { psbt: psbtOf([spend, hidden]), signInputs: { [PAYMENT]: [0] } })
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  const answer = await signing
  expect(answer.ok).toBe(true)
  expect(signedInputs(answer as { result: unknown })).toEqual([true, false])
  expect(broadcasts()).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-refuses-a-hash-type-it-never-signs] answers -32001 in words of its own, before any question or sheet, when an input to sign names a hash type the wallet signs none of, and signs the named input when only another input does', async () => {
  const where = await dapp()
  await connect(where)
  const asksAnother = { ...spend, sighashType: SigHash.SINGLE_ANYONECANPAY }
  const hidden = { script: ownScript(BIP84(1), 'p2wpkh'), amount: 1_000n, path: BIP84(1), fingerprint: MASTER_FINGERPRINT, proof: true, sighashType: SigHash.SINGLE_ANYONECANPAY }

  for (const params of [{ psbt: psbtOf([asksAnother]), signInputs: { [PAYMENT]: [0] } }, { psbt: psbtOf([asksAnother]) }, { psbt: psbtOf([asksAnother]), signInputs: { [PAYMENT]: [0] }, broadcast: true }]) {
    const reply = await request(where, 'signPsbt', params)
    expect(reply, JSON.stringify(params)).toEqual(refused(-32001))
    expect((reply as { message: string }).message).toContain('hash type')
  }
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
  expect(broadcasts()).toEqual([])

  // The hash type of an input the page did not ask the wallet to sign is the page's own.
  const signing = request(where, 'signPsbt', { psbt: psbtOf([spend, hidden]), signInputs: { [PAYMENT]: [0] } })
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  const answer = await signing
  expect(answer.ok).toBe(true)
  expect(signedInputs(answer as { result: unknown })).toEqual([true, false])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-confirms] reads the transaction that proves an input\'s amount from the Bitcoin node when the page left it out, and sends the signed payment once when asked', async () => {
  const where = await dapp()
  await connect(where)
  const before = broadcasts().length

  const sending = request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [0] }, broadcast: true })
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(new URL(where.server.origin).host)
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  const sent = await sending
  expect(sent).toMatchObject({ ok: true, result: { txid: BROADCAST_TXID } })
  expect(signedInputs(sent as { result: unknown })).toEqual([true])
  expect(broadcasts()).toHaveLength(before + 1)
  const tx = Transaction.fromRaw(hex.decode(broadcasts()[before] as string), { allowUnknownOutputs: true, allowUnknownInputs: true })
  expect(Array.from({ length: tx.outputsLength }, (_, at) => tx.getOutput(at).amount)).toContain(90_000n)

  const refusedSend = request(where, 'signPsbt', { psbt: psbtOf([spend]), signInputs: { [PAYMENT]: [0] }, broadcast: true })
  await pressReject(await waitConfirm(app))
  expect(await refusedSend).toEqual(refused(-32000))
  expect(broadcasts()).toHaveLength(before + 1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-confirms] reads the previous transactions of a P2WPKH input and a foreign P2TR input beside it, shows a checked fee and signs the named input only', async () => {
  const where = await dapp()
  await connect(where)

  const signing = request(where, 'signPsbt', { psbt: mixedPsbt(foreign), signInputs: { [PAYMENT]: [0] } })
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  const words = `${read.headline} ${read.payloadRows.join(' ')} ${read.note}`
  expect(words).not.toMatch(/cannot be checked/)
  expect(words).toMatch(/Fee 1,?000 sats/)
  expect(read.risk).not.toMatch(/severe/i)
  await pressConfirm(sheet)
  const answer = await signing
  expect(answer.ok).toBe(true)
  expect(signedInputs(answer as { result: unknown })).toEqual([true, false])
  const asked = esplora.requests.map((item) => item.url)
  expect(asked).toContain(`/tx/${COIN.txid}/hex`)
  expect(asked).toContain(`/tx/${FOREIGN_FUNDING.txid}/hex`)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-confirms] shows a severe sheet and signs nothing when the node cannot serve the previous transaction of the foreign P2TR input', async () => {
  const where = await dapp()
  await connect(where)
  const sent = broadcasts().length

  const signing = request(where, 'signPsbt', { psbt: mixedPsbt({ ...foreign, txid: 'ee'.repeat(32) }), signInputs: { [PAYMENT]: [0] } })
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(`${read.headline} ${read.payloadRows.join(' ')} ${read.note}`).toMatch(/cannot be checked/)
  expect(read.risk).toMatch(/severe/i)
  await pressReject(sheet).catch(() => {})
  const answer = await signing
  expect(answer.ok).toBe(false)
  expect(broadcasts()).toHaveLength(sent)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-sign-psbt-confirms] signs a message with the payment address after a Confirm and refuses an address the page was not given', async () => {
  const where = await dapp()
  await connect(where)

  expect(await request(where, 'signMessage', { address: ORDINALS, message: 'hi' })).toEqual(refused(-32001))
  expect(await request(where, 'signMessage', { address: ownAddress(BIP84(1), 'p2wpkh'), message: 'hi' })).toEqual(refused(-32002))
  expect(await questionGone(app)).toBe(true)

  const signing = request(where, 'signMessage', { address: PAYMENT, message: 'Log in at 14:02' })
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  expect((await readConfirm(sheet)).payloadRows.join(' ')).toContain('Log in at 14:02')
  await pressConfirm(sheet)
  expect(await signing).toMatchObject({ ok: true, result: { address: PAYMENT, protocol: 'BIP322', signature: expect.stringMatching(/^[A-Za-z0-9+/]+=*$/) as unknown as string } })

  const rejected = request(where, 'signMessage', { address: PAYMENT, message: 'again' })
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual(refused(-32000))
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-send-transfer-confirms] builds a payment from the confirmed coins of the payment address, asks for the sign and broadcast rows, and sends it once after a Confirm; a Reject sends nothing', async () => {
  const where = await dapp()
  await connect(where)
  const before = broadcasts().length

  expect(await request(where, 'sendTransfer', { recipients: [{ address: MERCHANT, amount: 0 }] })).toEqual(refused(-32602))

  const sending = request(where, 'sendTransfer', { recipients: [{ address: MERCHANT, amount: 20_000 }] })
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.asker).toContain(new URL(where.server.origin).host)
  expect(`${read.headline} ${read.payloadRows.join(' ')} ${read.shellRows.join(' ')}`).toContain(MERCHANT)
  await pressConfirm(sheet)
  expect(await sending).toEqual({ ok: true, result: { txid: BROADCAST_TXID } })
  expect(broadcasts()).toHaveLength(before + 1)
  const tx = Transaction.fromRaw(hex.decode(broadcasts()[before] as string), { allowUnknownOutputs: true, allowUnknownInputs: true })
  const paid = Array.from({ length: tx.outputsLength }, (_, at) => tx.getOutput(at))
  expect(paid.some((output) => output.amount === 20_000n && hex.encode(output.script as Uint8Array) === MERCHANT_SCRIPT)).toBe(true)

  const rejected = request(where, 'sendTransfer', { recipients: [{ address: MERCHANT, amount: 20_000 }] })
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual(refused(-32000))
  expect(broadcasts()).toHaveLength(before + 1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:bitcoin-provider-connect-in-private-window-shows-notice] shows the notice in a private window with no Account, answers -32000 only once the person closes it, and joins a second request to the same notice', async () => {
  const launched = await launchShell({ args: ['--orivon-private'] })
  try {
    const privateApp = launched.app
    await stubNativeDialogs(privateApp)
    const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
    servers.push(server)
    const view = await visit(privateApp, launched.chrome, `${server.origin}/`)

    const pending = pageCall(server, view, async (): Promise<Array<number | string | undefined>> => {
      const mark = window as unknown as { __settled?: number, OrivonProviders: { BitcoinProvider: { request: (method: string, params: unknown) => Promise<{ error?: { code: number } }> } } }
      mark.__settled = 0
      const ask = async (): Promise<number | string | undefined> => {
        try { return (await mark.OrivonProviders.BitcoinProvider.request('getAddresses', { purposes: ['payment'] })).error?.code } finally { mark.__settled = (mark.__settled ?? 0) + 1 }
      }
      return await Promise.all([ask(), ask()])
    })

    const panel = await waitQuestion(privateApp)
    const said = await readQuestion(panel)
    expect(said.message).toBe(PRIVATE_WORDS)
    expect(said.buttons).toEqual(['Close'])
    await delay(1_500)
    expect(await view.evaluate(() => (window as unknown as { __settled?: number }).__settled), 'no answer reaches the page before Close').toBe(0)

    await answerQuestion(privateApp, 'Close')
    expect(await pending).toEqual([-32000, -32000])
    expect(await questionGone(privateApp)).toBe(true)
    expect(await noNativeDialogs(privateApp)).toEqual([])
  } finally {
    await closeElectron(launched.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 2)
