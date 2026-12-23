// `window.OrivonProviders.BitcoinProvider` and its `window.btc_providers` entry (WBIP-004), from a real page in the real shell. The
// provider is a compatibility shim over the Bitcoin codes: it is listed in an ordinary tab's top frame before the page's first script
// runs and in no frame below it; a request that only reads or signs never starts a connect, connecting asks the ordinary code question
// once and remembers a Not now, a method it does not serve is answered -32601, and a private window shows its notice. The Account holds
// the published BIP-39 test phrase, and the chain is an Esplora fixture on loopback. What the Bitcoin Crypto and the node answer once a
// site is connected (the addresses, the balance, a PSBT, a message, a payment) is
// `src/packages/wallet/e2e/e2e-bitcoin-provider-signing.test.ts`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-bitcoin-provider.test.ts
import { base64, hex } from '@scure/base'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript, PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone } from '../support/confirm-support.js'
import { startEsploraNames } from '../support/esplora-fixture.js'
import type { EsploraNames } from '../support/esplora-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { refused, request } from './bitcoin-support.js'
import type { Dapp } from './bitcoin-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const PAYMENT = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const OUTSIDE = hex.decode('0014' + '11'.repeat(20))
const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

const spend = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT }
const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }
const psbtOf = (inputs: Parameters<typeof buildPsbt>[0]): string => base64.encode(buildPsbt(inputs, [{ script: OUTSIDE, amount: 90_000n }, change]).bytes)

let app: ElectronApplication
let chrome: Page
let names: EsploraNames
const servers: AppServer[] = []

beforeAll(async () => {
  names = await startEsploraNames()
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ...names.env } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await names.close()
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
it('[app:bitcoin-provider-announces-orivon] lists the Crypto that declares the door in window.btc_providers before the first script runs, with a provider the library finds by its id', async () => {
  const { view } = await dapp()

  const first = await view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({
    listed: true, writable: true, configurable: true,
    entry: { id: 'OrivonProviders.BitcoinProvider', name: 'Test Bitcoin', icon: expect.stringMatching(/^data:image\//), frozen: true },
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

it('[app:bitcoin-provider-get-addresses-asks-to-connect] answers getInfo with no connection, never starts a connect for a read or a signature, asks once for getAddresses and remembers a Not now', async () => {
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
  await answerQuestion(app, 'Not now')
  expect(await declined).toEqual(refused(-32000))
  expect(await request(where, 'getAddresses', BOTH)).toEqual(refused(-32000))
  expect(await questionGone(app)).toBe(true)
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
