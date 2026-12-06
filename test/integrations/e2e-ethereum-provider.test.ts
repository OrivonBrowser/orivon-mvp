// `window.ethereum` and its EIP-6963 announce, from a real page in the real shell. The provider is a compatibility shim over the
// wallet codes: it exists in an ordinary tab's top frame before the page's first script runs, and in no frame below it; connecting
// asks the ordinary code question, a signature draws the confirm sheet, and a transaction reaches the execution server once. The Account holds the
// published BIP-39 test phrase, and the chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-provider.test.ts
import { recoverMessageAddress, recoverTransactionAddress } from 'viem'
import type { Hex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { hashOfRaw, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { delay } from '../support/smoke-helpers.mjs'
import { allowOnThisSite, request, refused } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const RECIPIENT = '0x1111111111111111111111111111111111111111'
const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rpc.close()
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

it('[app:ethereum-provider-announces-orivon] has window.ethereum before the first script runs, writable and configurable, and answers a requestProvider with Orivon', async () => {
  const { view } = await dapp()

  const first = await view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({ present: true, writable: true, configurable: true, isMetaMask: false, methods: ['request', 'on', 'removeListener'] })

  const announced = await view.evaluate(() => (window as unknown as { __announced: Array<{ name: string, rdns: string, uuid: string, icon: string, frozen: boolean, sameProvider: boolean }> }).__announced)
  expect(announced.length).toBeGreaterThanOrEqual(1)
  for (const entry of announced) {
    expect(entry).toMatchObject({ name: 'Orivon', rdns: 'org.orivon', icon: 'data:image/svg+xml;base64,', frozen: true, sameProvider: true })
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

/** Connects the page through the ordinary question and returns the words of that question. */
async function connect (where: Where): Promise<Awaited<ReturnType<typeof readQuestion>>> {
  const pending = request(where, 'eth_requestAccounts')
  const said = await allowOnThisSite(app)
  expect(await pending).toEqual({ ok: true, result: [ADDRESS] })
  return said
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
  for (const method of ['eth_sign', 'eth_signTransaction', 'wallet_addEthereumChain', 'wallet_watchAsset', 'eth_subscribe']) {
    expect(await request(where, method, []), method).toEqual(refused(4200))
  }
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

  const signing = request(where, 'personal_sign', [hexMessage, ADDRESS.toLowerCase()])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.headline).toBe('Sign a message')
  expect(read.payloadRows.join(' ')).toContain(message)
  await pressConfirm(sheet)
  const signed = await signing
  expect(signed.ok).toBe(true)
  expect(await recoverMessageAddress({ message, signature: (signed as { result: Hex }).result })).toBe(ADDRESS)

  const rejected = request(where, 'personal_sign', [hexMessage, ADDRESS])
  await pressReject(await waitConfirm(app))
  expect(await rejected).toEqual(refused(4001))
  expect(await questionGone(app)).toBe(true)

  const typed = request(where, 'eth_signTypedData_v4', [ADDRESS, JSON.stringify({ types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'Ether Mail' }, message: { contents: 'Hello' } })])
  await pressReject(await waitConfirm(app))
  expect(await typed).toEqual(refused(4001))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

/** A Sign-In with Ethereum message written for `host`, with the parts a page chooses. */
function signInMessage (host: string, parts: { readonly statement: string, readonly uri: string, readonly resources?: readonly string[] }): string {
  return [
    `${host} wants you to sign in with your Ethereum account:`, ADDRESS, '', parts.statement, '', `URI: ${parts.uri}`, 'Version: 1', 'Chain ID: 1', 'Nonce: 32891756', 'Issued At: 2026-01-01T00:00:00.000Z',
    ...(parts.resources === undefined ? [] : ['Resources:', ...parts.resources.map((resource) => `- ${resource}`)])
  ].join('\n')
}

/** Where the rows of the facts strip stand in the sheet's page, and whether its buttons stand in the page. */
async function reachOfSheet (sheet: Page, lastRow: string): Promise<{ scrolls: boolean, overflowY: string, lastWithin: boolean, buttonsInPage: boolean, pillInView: boolean, headlineInView: boolean, sheetFits: boolean }> {
  return await sheet.evaluate((label) => {
    const inView = (selector: string): boolean => { const box = document.querySelector<HTMLElement>(selector)?.getBoundingClientRect(); return box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight + 1 && box.height > 0 }
    const main = document.querySelector<HTMLElement>('.cs-facts-scroll')
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.cs-payload-rows dt'))
    const last = rows.find((dt) => dt.textContent === label)?.nextElementSibling as HTMLElement | undefined
    if (main === null || last === undefined) return { scrolls: false, overflowY: '', lastWithin: false, buttonsInPage: false, pillInView: false, headlineInView: false, sheetFits: false }
    last.scrollIntoView({ block: 'end' })
    const strip = main.getBoundingClientRect()
    const at = last.getBoundingClientRect()
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cs-reject, .cs-confirm')).map((button) => button.getBoundingClientRect())
    return {
      scrolls: main.scrollHeight > main.clientHeight,
      overflowY: getComputedStyle(main).overflowY,
      lastWithin: at.top >= strip.top - 1 && at.bottom <= strip.bottom + 1,
      buttonsInPage: buttons.length === 2 && buttons.every((box) => box.top >= 0 && box.bottom <= window.innerHeight && box.height > 0),
      pillInView: inView('.cs-risk'),
      headlineInView: inView('.cs-headline'),
      sheetFits: inView('.cs')
    }
  }, lastRow)
}

/** In a window with too little room to pin the headline over scrolling rows, the whole sheet scrolls: whether the last row and the buttons can each be brought into view. */
async function reachOfTightSheet (sheet: Page, lastRow: string): Promise<{ tight: boolean, scrollsAsWhole: boolean, lastReached: boolean, buttonsReached: boolean, sheetFits: boolean }> {
  return await sheet.evaluate((label) => {
    const cs = document.querySelector<HTMLElement>('.cs')
    const last = Array.from(document.querySelectorAll<HTMLElement>('.cs-payload-rows dt')).find((dt) => dt.textContent === label)?.nextElementSibling as HTMLElement | undefined
    if (cs === null || last === undefined) return { tight: false, scrollsAsWhole: false, lastReached: false, buttonsReached: false, sheetFits: false }
    last.scrollIntoView({ block: 'end' })
    const frame = cs.getBoundingClientRect()
    const at = last.getBoundingClientRect()
    const lastReached = at.height > 0 && at.top >= frame.top - 1 && at.bottom <= frame.bottom + 1
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cs-reject, .cs-confirm'))
    for (const button of buttons) button.scrollIntoView({ block: 'end' })
    const boxes = buttons.map((button) => button.getBoundingClientRect())
    return {
      tight: cs.dataset['tight'] !== undefined,
      scrollsAsWhole: cs.scrollHeight > cs.clientHeight,
      lastReached,
      buttonsReached: boxes.length === 2 && boxes.every((box) => box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight + 1),
      sheetFits: frame.bottom <= window.innerHeight + 1
    }
  }, lastRow)
}

it('[app:ethereum-sign-in-sheet-shows-what-it-grants] draws the whole statement, the address the signature is for and every resource of a sign-in, warns when the address is on another site, keeps every row and the buttons within reach, and signs nothing after Reject', async () => {
  const where = await dapp()
  await connect(where)
  const host = new URL(where.server.origin).host
  let rightAsked = false
  const sign = async (text: string): Promise<{ read: Awaited<ReturnType<typeof readConfirm>>, sheet: Page, done: () => Promise<void> }> => {
    const signing = request(where, 'personal_sign', [`0x${Buffer.from(text).toString('hex')}`, ADDRESS])
    if (!rightAsked) {
      await allowOnThisSite(app)
      rightAsked = true
    }
    const sheet = await waitConfirm(app)
    return { read: await readConfirm(sheet), sheet, done: async () => { await pressReject(sheet); expect(await signing).toEqual(refused(4001)) } }
  }

  const statement = `${'I accept the terms of this service. '.repeat(24)}I also give 0xAbCd1234 full control of this account.`
  expect(statement.length).toBeGreaterThan(600)
  const resources = Array.from({ length: 11 }, (_, at) => `https://files${at.toString()}.other.example/v1/${'p'.repeat(40)}`)
  resources.push('urn:recap:eyJhdHQiOnt9fQ')
  const foreign = await sign(signInMessage(host, { statement, uri: 'https://other.example/login', resources }))
  expect(foreign.read.headline).toBe(`Sign in to "${host}"`)
  expect(foreign.read.payloadRows).toContain(`Statement: "${statement}"`)
  expect(foreign.read.payloadRows).toContain('URI: "https://other.example/login"')
  for (const [at, resource] of resources.entries()) expect(foreign.read.payloadRows, `resource ${(at + 1).toString()}`).toContain(`Resource ${(at + 1).toString()}: "${resource}"`)
  expect(foreign.read.chips).toEqual([`The statement is ${statement.length.toString()} characters: read it to the end`, 'The address it is for is not on the site it names', 'It also gives the site permissions to act for you'])
  expect(foreign.read.risk).toMatch(/high/i)
  expect(await reachOfSheet(foreign.sheet, `Resource ${resources.length.toString()}`)).toEqual({ scrolls: true, overflowY: 'auto', lastWithin: true, buttonsInPage: true, pillInView: true, headlineInView: true, sheetFits: true })
  await foreign.done()

  const calm = await sign(signInMessage(host, { statement: 'Sign in to the shop.', uri: `${where.server.origin}/login` }))
  expect(calm.read.payloadRows).toContain(`URI: "${where.server.origin}/login"`)
  expect(calm.read.chips).toEqual([])
  expect(calm.read.risk).toMatch(/medium/i)
  await calm.done()

  const grant = 'I also give 0xAbCd1234 full control of this account.'
  const hugeStatement = `${'I accept the terms of this service. '.repeat(1700)}${grant}`
  const huge = await sign(signInMessage(host, { statement: hugeStatement, uri: `${where.server.origin}/login` }))
  expect(huge.read.chips).toEqual([`The statement is ${hugeStatement.length.toString()} characters: read it to the end`])
  expect(huge.read.risk).toMatch(/high/i)
  expect(huge.read.confirm).toBe('Sign (press twice)')
  expect(huge.read.payloadRows).toContain(`Statement: "${hugeStatement}"`)
  await huge.done()

  // Padding that draws as a blank is spelled out and counted, so the clause after it is neither hidden behind it nor rated calmly.
  for (const [blank, spelled] of [['\u2800', '\\u{2800}'], ['\u3164', '\\u{3164}']] as const) {
    const padded = `Sign in to the shop.${blank.repeat(3000)}${grant}`
    const shown = `Sign in to the shop.${spelled.repeat(3000)}${grant}`
    const blanked = await sign(signInMessage(host, { statement: padded, uri: `${where.server.origin}/login` }))
    expect(blanked.read.payloadRows, spelled).toContain(`Statement: "${shown}"`)
    expect(blanked.read.chips).toEqual([`The statement is ${shown.length.toString()} characters: read it to the end`])
    expect(blanked.read.risk).toMatch(/high/i)
    expect(blanked.read.confirm).toBe('Sign (press twice)')
    await blanked.done()
  }

  // A window as short as a laptop's leaves the sheet less than its full height: only the rows scroll, and the headline, the pill and both buttons stay in view.
  try {
    await prepareWindow(app, { width: 900, height: 560 })
    const short = await sign(signInMessage(host, { statement, uri: 'https://other.example/login', resources }))
    expect(await reachOfSheet(short.sheet, `Resource ${resources.length.toString()}`)).toEqual({ scrolls: true, overflowY: 'auto', lastWithin: true, buttonsInPage: true, pillInView: true, headlineInView: true, sheetFits: true })
    await short.done()

    // The shortest window leaves no height to pin anything over the rows: the sheet scrolls as a whole, and the last row and both buttons can be reached.
    await prepareWindow(app, { width: 500, height: 400 })
    const least = await sign(signInMessage(host, { statement, uri: 'https://other.example/login', resources }))
    expect(await reachOfTightSheet(least.sheet, `Resource ${resources.length.toString()}`)).toEqual({ tight: true, scrollsAsWhole: true, lastReached: true, buttonsReached: true, sheetFits: true })
    await least.done()
  } finally {
    await prepareWindow(app)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-send-transaction-confirms-and-broadcasts] asks for the sign and broadcast rows in one question, signs on a Confirm as the address the page was given, and the execution server receives the transaction once; a Reject sends nothing', async () => {
  const where = await dapp()
  await connect(where)
  const before = rpc.sends.length

  const sending = request(where, 'eth_sendTransaction', [{ to: RECIPIENT, value: '0xde0b6b3a7640000' }])
  const asked = await allowOnThisSite(app)
  expect(asked.origin).toContain(new URL(where.server.origin).host)
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.asker).toContain(new URL(where.server.origin).host)
  expect(read.headline).toContain('Send 1 ETH')
  // The wallet package's Ethereum Crypto reads the transaction, so its rows are the request's own as an installed integration's are: drawn as the payload's, never as the shell's, whatever their labels say.
  expect(read.readBy).toContain('Read by Orivon Ethereum')
  expect(read.shellRows.filter((row) => /^(To|Fee):/.test(row))).toEqual([])
  expect(read.payloadRows.join(' ').toLowerCase()).toContain(RECIPIENT)
  // The fee is a ceiling written in at most three significant digits, not the eighteen places of gas times the fee cap.
  const fee = /^Fee: up to ([\d.]+) ETH$/.exec(read.payloadRows.find((row) => row.startsWith('Fee: ')) ?? '')?.[1] ?? ''
  expect(Number(fee)).toBeGreaterThan(0)
  expect(fee.replace('.', '').replace(/^0+/, '').length).toBeLessThanOrEqual(3)
  await pressConfirm(sheet)
  const sent = await sending
  expect(sent.ok).toBe(true)

  const raw = rpc.sends[before]
  expect(rpc.sends).toHaveLength(before + 1)
  expect((sent as { result: string }).result).toBe(hashOfRaw(raw as string))
  expect(await recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` })).toBe(ADDRESS)

  const refused4001 = request(where, 'eth_sendTransaction', [{ from: ADDRESS, to: RECIPIENT, value: '0x1' }])
  await pressReject(await waitConfirm(app))
  expect(await refused4001).toEqual(refused(4001))
  expect(rpc.sends).toHaveLength(before + 1)

  expect(await request(where, 'eth_sendTransaction', [{ from: RECIPIENT, to: RECIPIENT, value: '0x1' }])).toEqual(refused(4100))
  expect(await confirmGone(app)).toBe(true)
  expect(rpc.sends).toHaveLength(before + 1)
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
