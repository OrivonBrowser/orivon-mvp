// What the wallet package's own Ethereum Crypto and Account make of a page's request, from a real page in the real shell: a Sign-In with Ethereum message is drawn as a sign-in (the whole
// statement, the address the signature is for, every resource, warnings the Crypto raises, every row and both buttons within reach, signs nothing after Reject), and a transaction is read in the
// Crypto's own words (its rows drawn as the payload's, the fee a ceiling in at most three significant digits) and signed by the Account that holds the published BIP-39 test phrase, the execution
// server receiving it once. The chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-sign-in-and-fee.test.ts
import { recoverTransactionAddress } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { hashOfRaw, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { prepareWindow } from '../../../../test/support/qa-visual.js'
import { allowOnThisSite, request, refused } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const RECIPIENT = '0x1111111111111111111111111111111111111111'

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

async function dapp (): Promise<Dapp> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** Connects the page through the ordinary question. */
async function connect (where: Dapp): Promise<void> {
  const pending = request(where, 'eth_requestAccounts')
  await allowOnThisSite(app)
  expect(await pending).toEqual({ ok: true, result: [ADDRESS] })
}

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
  // The warnings are the Crypto's own words, in the box that names it, and none is drawn as the browser's.
  expect(foreign.read.chips).toEqual([])
  expect(foreign.read.saidBy).toContain('Orivon Ethereum')
  expect(foreign.read.saidChips).toEqual([`The statement is ${statement.length.toString()} characters: read it to the end`, 'The address it is for is not on the site it names', 'It also gives the site permissions to act for you'])
  expect(foreign.read.risk).toMatch(/high/i)
  expect(await reachOfSheet(foreign.sheet, `Resource ${resources.length.toString()}`)).toEqual({ scrolls: true, overflowY: 'auto', lastWithin: true, buttonsInPage: true, pillInView: true, headlineInView: true, sheetFits: true })
  await foreign.done()

  const calm = await sign(signInMessage(host, { statement: 'Sign in to the shop.', uri: `${where.server.origin}/login` }))
  expect(calm.read.payloadRows).toContain(`URI: "${where.server.origin}/login"`)
  expect(calm.read.saidChips).toEqual([])
  expect(calm.read.risk).toMatch(/medium/i)
  await calm.done()

  const grant = 'I also give 0xAbCd1234 full control of this account.'
  const hugeStatement = `${'I accept the terms of this service. '.repeat(1700)}${grant}`
  const huge = await sign(signInMessage(host, { statement: hugeStatement, uri: `${where.server.origin}/login` }))
  expect(huge.read.saidChips).toEqual([`The statement is ${hugeStatement.length.toString()} characters: read it to the end`])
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
    expect(blanked.read.saidChips).toEqual([`The statement is ${shown.length.toString()} characters: read it to the end`])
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
