// `window.ethereum` and its EIP-6963 announce, from a real page in the real shell. The provider is a compatibility shim over the
// wallet codes: it exists in an ordinary tab's top frame before the page's first script runs, and in no frame below it; connecting
// asks the ordinary code question, a signature draws the confirm sheet (a Sign-In with Ethereum one carries the browser's own cautions whatever the Crypto wrote, and two presses), and a transaction reaches the execution server once. The Account is the fixture
// Account of test/apps/integrations/test-account/, which holds no key: the spec plays its device, which gives the Account its public key and signs what the
// Account is asked. The Crypto that spells the address, reads each request for the sheet and builds each answer is the fixture Ethereum Crypto of a site
// (test/apps/integrations/eth-crypto-fixture/), installed and made the Ethereum Crypto before any page connects, so a fee or a gas figure the spec reads
// follows that Crypto's one rule. The chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-provider.test.ts
import { getAddress, parseTransaction, recoverMessageAddress, recoverTransactionAddress } from 'viem'
import type { Hex, TransactionSerializedLegacy } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readByLine, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { NONCE, hashOfRaw, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { ETH_CRYPTO_NAME, ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { allowOnThisSite, request, refused } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { WAIT_ORIGIN, WAIT_PRINCIPAL, allowWithAccount, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, askedOne, deviceSignsOne, giveDeviceKey } from './third-party-account-series-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

/** The address of the device's key, spelled as the installed Crypto spells it. */
const ADDRESS = getAddress(DEVICE_ADDRESS)
const RECIPIENT = '0x1111111111111111111111111111111111111111'
const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  run = await launchAccountRig({ ethCrypto: true, noBuildAccount: true, env: { ORIVON_TEST_ETH_RPC: rpc.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  const installed = await installFrom(app, WAIT_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  // The wallet holds an Account to the key it answered first for a path, so the key the device has is given before anything reads it.
  await giveDeviceKey(app, WAIT_PRINCIPAL)
  await installEthCrypto(app, chrome)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await rpc?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's very first script: it records what it finds on `window` the moment it runs, and asks for the announce. */
const FIRST_SCRIPT = `
const own = Object.getOwnPropertyDescriptor(window, 'ethereum')
const provider = window.ethereum
window.__first = {
  present: provider !== undefined,
  writable: own?.writable,
  configurable: own?.configurable,
  isMetaMask: provider !== undefined && 'isMetaMask' in provider,
  methods: provider === undefined ? [] : ['request', 'on', 'removeListener'].filter((name) => typeof provider[name] === 'function')
}
window.__announced = []
window.addEventListener('eip6963:announceProvider', (event) => {
  const { info, provider: announced } = event.detail
  window.__announced.push({ name: info.name, rdns: info.rdns, uuid: info.uuid, icon: info.icon.slice(0, 26), frozen: Object.isFrozen(event.detail), sameProvider: announced === window.ethereum })
})
window.dispatchEvent(new Event('eip6963:requestProvider'))
`

async function dapp (): Promise<{ server: AppServer, view: Page }> {
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><script src="/first.js"></script><body><iframe src="/frame.html" id="below"></iframe></body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT },
    '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' }
  })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

it('[app:ethereum-provider-announces-orivon] has window.ethereum before the first script runs, writable and configurable, and answers a requestProvider with the name of the Crypto that declares it', async () => {
  const { view } = await dapp()

  const first = await view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({ present: true, writable: true, configurable: true, isMetaMask: false, methods: ['request', 'on', 'removeListener'] })

  const announced = await view.evaluate(() => (window as unknown as { __announced: Array<{ name: string, rdns: string, uuid: string, icon: string, frozen: boolean, sameProvider: boolean }> }).__announced)
  expect(announced.length).toBeGreaterThanOrEqual(1)
  for (const entry of announced) {
    expect(entry).toMatchObject({ name: ETH_CRYPTO_NAME, rdns: 'org.orivon', icon: 'data:image/svg+xml;base64,', frozen: true, sameProvider: true })
    expect(entry.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-provider-announces-orivon] gives a frame below the top frame no provider, and the announce is the top frame\'s alone', async () => {
  const { view } = await dapp()

  const below = await view.evaluate(() => {
    const frame = document.getElementById('below') as HTMLIFrameElement
    const inner = frame.contentWindow as unknown as { ethereum?: unknown, orivon?: unknown }
    return { ethereum: typeof inner.ethereum, orivon: typeof inner.orivon }
  })
  expect(below).toEqual({ ethereum: 'undefined', orivon: 'undefined' })
}, QA_TEST_TIMEOUT_MS)

type Where = Dapp

/** Connects the page through the ordinary question, answered with the installed Account; the address the page is given is the one the installed Crypto spelled. */
async function connect (where: Where): Promise<void> {
  const pending = request(where, 'eth_requestAccounts')
  await allowWithAccount(app)
  expect(await pending).toEqual({ ok: true, result: [ADDRESS] })
  expect((await ethCryptoState(app)).calls.addressFromKey, 'the installed Crypto spelled an address').toBeGreaterThan(0)
}

it('[app:ethereum-request-accounts-asks-to-connect] answers no account until the person allows it: eth_accounts never asks, eth_requestAccounts asks once and a decline is 4001', async () => {
  const where = await dapp()

  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [] })
  expect(await request(where, 'wallet_getPermissions')).toEqual({ ok: true, result: [] })
  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0x1' })
  expect(await request(where, 'net_version')).toEqual({ ok: true, result: '1' })
  expect(await questionGone(app)).toBe(true)

  const declined = request(where, 'eth_requestAccounts')
  const question = await waitQuestion(app)
  const said = await readQuestion(question)
  expect(said.origin).toContain(new URL(where.server.origin).host)
  await answerQuestion(app, 'Not now')
  expect(await declined).toEqual(refused(4001))
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [] })
  // Not now holds for the whole visit, as it does for orivon.use: a page that asks again is declined without a second question.
  expect(await request(where, 'eth_requestAccounts')).toEqual(refused(4001))
  expect(await questionGone(app)).toBe(true)

  const fresh = await dapp()
  await connect(fresh)
  expect(await request(fresh, 'eth_accounts')).toEqual({ ok: true, result: [ADDRESS] })
  expect(await request(fresh, 'wallet_getPermissions')).toEqual({ ok: true, result: [{ invoker: fresh.server.origin, parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [ADDRESS] }] }] })
  expect(await request(fresh, 'eth_requestAccounts')).toEqual({ ok: true, result: [ADDRESS] })
  expect(await questionGone(app)).toBe(true)

  expect(await request(fresh, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })
  expect(await request(fresh, 'eth_accounts')).toEqual({ ok: true, result: [] })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-eth-sign-refused] answers 4200 to the methods it will not serve, and -32601 to one it does not know, without a question', async () => {
  const where = await dapp()
  for (const method of ['eth_sign', 'eth_signTransaction', 'wallet_watchAsset', 'eth_subscribe']) {
    expect(await request(where, method, []), method).toEqual(refused(4200))
  }
  // A chain the wallet is not on cannot be added to it.
  expect(await request(where, 'wallet_addEthereumChain', [{ chainId: '0x89' }])).toEqual(refused(4200))
  expect(await request(where, 'eth_somethingElse', [])).toEqual(refused(-32601))
  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-chain-switch-refused-off-the-wallets-chain] switches to the chain the wallet is on (mainnet here) and answers 4902 for any other chain, without a question', async () => {
  const where = await dapp()
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual({ ok: true, result: null })
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }])).toEqual(refused(4902))
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0x89' }])).toEqual(refused(4902))
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: 'one' }])).toEqual(refused(-32602))
  expect(await questionGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-personal-sign-confirms-and-recovers] signs a message after the sign question and a Confirm, with a signature that recovers to the address the page was given, signs nothing after Reject, and refuses an address the page was not given', async () => {
  const where = await dapp()
  const message = 'Log in to the exchange at 14:02'
  const hexMessage = `0x${Buffer.from(message).toString('hex')}`
  expect(await request(where, 'personal_sign', [hexMessage, ADDRESS])).toEqual(refused(4100))
  expect(await questionGone(app)).toBe(true)

  await connect(where)
  expect(await request(where, 'personal_sign', [hexMessage, RECIPIENT])).toEqual(refused(4100))
  expect(await questionGone(app)).toBe(true)

  const askedBefore = (await askedOne(app, WAIT_PRINCIPAL)).length
  const signing = request(where, 'personal_sign', [hexMessage, ADDRESS.toLowerCase()])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.headline).toBe('Sign a message')
  expect(read.payloadRows.join(' ')).toContain(message)
  expect(read.readBy, 'the sheet names the installed Crypto that read the request').toMatch(readByLine(ETH_CRYPTO_NAME))
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing before the person says yes').toBe(askedBefore)
  await pressConfirm(sheet)
  const asked = await deviceSignsOne(app, WAIT_PRINCIPAL, askedBefore)
  expect(asked.payloadType).toBe('eth-personal-message')
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(await recoverMessageAddress({ message, signature: (signed as { result: Hex }).result })).toBe(ADDRESS)

  const rejected = request(where, 'personal_sign', [hexMessage, ADDRESS])
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual(refused(4001))
  expect(await questionGone(app)).toBe(true)
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing the person rejected').toBe(askedBefore + 1)

  const typed = request(where, 'eth_signTypedData_v4', [ADDRESS, JSON.stringify({ types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'Ether Mail' }, message: { contents: 'Hello' } })])
  await pressReject(await waitConfirm(app))
  expect(await typed).toEqual(refused(4001))
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing the person rejected').toBe(askedBefore + 1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-send-transaction-confirms-and-broadcasts] asks for the sign and broadcast rows in one question, signs on a Confirm as the address the page was given, and the execution server receives the transaction once; a Reject sends nothing', async () => {
  const where = await dapp()
  await connect(where)
  const before = rpc.sends.length
  const askedBefore = (await askedOne(app, WAIT_PRINCIPAL)).length

  const sending = request(where, 'eth_sendTransaction', [{ to: RECIPIENT, value: '0xde0b6b3a7640000' }])
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(new URL(where.server.origin).host)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.asker).toContain(new URL(where.server.origin).host)
  // The installed Crypto reads the transaction in its own words, so its rows are the request's own as an installed integration's are: drawn as the payload's, never as the shell's, whatever their labels say.
  expect(read.headline).toBe('Send a transaction')
  expect(read.readBy, 'the sheet names the installed Crypto that read the request').toMatch(readByLine(ETH_CRYPTO_NAME))
  expect(read.shellRows.filter((row) => /^(To|Fee):/.test(row))).toEqual([])
  expect(read.payloadRows.join(' ').toLowerCase()).toContain(RECIPIENT)
  expect(read.payloadRows).toContain('Value (wei): 1000000000000000000')
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing before the person says yes').toBe(askedBefore)
  await pressConfirm(sheet)
  await deviceSignsOne(app, WAIT_PRINCIPAL, askedBefore)
  const sent = await sending
  expect(sent.ok).toBe(true)

  const raw = rpc.sends[before] as `0x${string}`
  expect(rpc.sends).toHaveLength(before + 1)
  expect((sent as { result: string }).result).toBe(hashOfRaw(raw))
  expect(await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerializedLegacy })).toBe(ADDRESS)
  // What the installed Crypto's one rule makes of a call that names no gas, nonce or fee: the chain fixture's latest block has no base fee, so the transaction is a legacy one at the node's gas price
  // (1 gwei), with the node's estimate of gas (21,000) and the node's next nonce.
  expect(parseTransaction(raw)).toMatchObject({ type: 'legacy', chainId: 1, to: RECIPIENT, value: 10n ** 18n, gas: 21_000n, gasPrice: 1_000_000_000n, nonce: Number(BigInt(NONCE)) })

  const refused4001 = request(where, 'eth_sendTransaction', [{ from: ADDRESS, to: RECIPIENT, value: '0x1' }])
  await pressReject(await waitConfirm(app))
  expect(await refused4001).toEqual(refused(4001))
  expect(rpc.sends).toHaveLength(before + 1)
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing the person rejected').toBe(askedBefore + 1)

  expect(await request(where, 'eth_sendTransaction', [{ from: RECIPIENT, to: RECIPIENT, value: '0x1' }])).toEqual(refused(4100))
  expect(await confirmGone(app)).toBe(true)
  expect(rpc.sends).toHaveLength(before + 1)
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing after the refusal either').toBe(askedBefore + 1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

/** A Sign-In with Ethereum message (EIP-4361) written for `host`, with the parts a page chooses. */
function signInMessage (host: string, parts: { readonly statement: string, readonly uri: string, readonly resources: readonly string[] }): string {
  return [
    `${host} wants you to sign in with your Ethereum account:`, ADDRESS, '', parts.statement, '', `URI: ${parts.uri}`, 'Version: 1', 'Chain ID: 1', 'Nonce: 32891756', 'Issued At: 2026-01-01T00:00:00.000Z',
    'Resources:', ...parts.resources.map((resource) => `- ${resource}`)
  ].join('\n')
}

it('[app:ethereum-sign-in-sheet-shows-what-it-grants] draws a sign-in as the installed Crypto reads it, with no caution of the browser\'s own beside it, asks at the risk that Crypto says, and asks the Account nothing after Reject', async () => {
  const where = await dapp()
  await connect(where)
  const host = new URL(where.server.origin).host
  const statement = `${'I accept the terms of this service. '.repeat(24)}I also give 0xAbCd1234 full control of this account.`
  expect(statement.length).toBeGreaterThan(500)
  const message = signInMessage(host, { statement, uri: 'https://other.example/login', resources: ['https://files.other.example/v1/terms', 'urn:recap:eyJhdHQiOnt9fQ'] })
  const askedBefore = (await askedOne(app, WAIT_PRINCIPAL)).length

  const signing = request(where, 'personal_sign', [`0x${Buffer.from(message).toString('hex')}`, ADDRESS])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.readBy, 'the sheet names the one reading there is').toMatch(readByLine(ETH_CRYPTO_NAME))
  // This Crypto warns of nothing. What the wallet's own warns of in such a message is held in src/packages/wallet/e2e/e2e-ethereum-sign-in-and-fee.test.ts.
  expect(read.chips).toEqual([])
  expect(read.risk).toMatch(/medium/i)
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing while the person decides').toBe(askedBefore)

  await pressReject(sheet)
  expect(await signing).toEqual(refused(4001))
  expect(await questionGone(app)).toBe(true)
  expect((await askedOne(app, WAIT_PRINCIPAL)).length, 'the Account is asked for nothing the person rejected').toBe(askedBefore)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-connect-in-private-window-shows-notice] shows the notice in a private window with no Account, answers 4001 only once the person closes it, and joins a second request to the same notice', async () => {
  const launched = await launchShell({ args: ['--orivon-private'], env: { ORIVON_TEST_ETH_RPC: rpc.url } })
  try {
    const privateApp = launched.app
    await stubNativeDialogs(privateApp)
    const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
    servers.push(server)
    const view = await visit(privateApp, launched.chrome, `${server.origin}/`)

    const pending = pageCall(server, view, async (): Promise<Array<number | string | undefined>> => {
      const mark = window as unknown as { __settled?: number, ethereum: { request: (args: unknown) => Promise<unknown> } }
      mark.__settled = 0
      const ask = async (): Promise<number | string | undefined> => {
        try { await mark.ethereum.request({ method: 'eth_requestAccounts' }); return 'accounts' } catch (error) { return (error as { code?: number }).code } finally { mark.__settled = (mark.__settled ?? 0) + 1 }
      }
      return await Promise.all([ask(), ask()])
    })

    const panel = await waitQuestion(privateApp)
    const said = await readQuestion(panel)
    expect(said.message).toBe(PRIVATE_WORDS)
    expect(said.detail).toContain('Allow in private windows')
    expect(said.buttons).toEqual(['Close'])
    await delay(1_500)
    expect(await view.evaluate(() => (window as unknown as { __settled?: number }).__settled), 'no answer reaches the page before Close').toBe(0)

    await answerQuestion(privateApp, 'Close')
    expect(await pending).toEqual([4001, 4001])
    expect(await questionGone(privateApp)).toBe(true)
    expect(await noNativeDialogs(privateApp)).toEqual([])
  } finally {
    await closeElectron(launched.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 2)
