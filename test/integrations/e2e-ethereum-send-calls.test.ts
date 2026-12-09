// `window.ethereum`'s EIP-5792 `wallet_sendCalls`, driven by viem's own `sendCalls`, `getCallsStatus`, `waitForCallsStatus` and `getCapabilities` from a real page in the real shell, against a
// small chain on loopback that the spec holds, releases and changes by what it mines (test/support/series-chain-fixture.ts). A batch with no demand for atomicity runs as a series: one
// question for the group and one sheet for every call, the calls sent in order each after the one before is in a block, the status read back by the id the browser gave for the origin
// that asked and no other, and what EIP-5792 lists as refused (an atomic batch, another chain, a capability it lacks, more than eight calls, an address the site was not given) refused
// with the EIP's own codes before anything is asked. The Account is the fixture Account of test/apps/integrations/test-account/, which signs a series in one call and holds no key: the
// spec plays its device, which gives the Account its public key and each signature (third-party-account-series-support.ts).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-send-calls.test.ts
import { createWalletClient, custom, getAddress } from 'viem'
import type { Address, BaseError, WalletClient } from 'viem'
import { mainnet } from 'viem/chains'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { answerAndRead, answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain, SentTransaction } from '../support/series-chain-fixture.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { refused, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { readSeries } from './series-sheet-support.js'
import { MANY_ORIGIN, MANY_PRINCIPAL, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, answerMany, answerOne, askedMany, askedOne, deviceSigns, giveDeviceKey, waitAskedMany } from './third-party-account-series-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = getAddress(DEVICE_ADDRESS)
const WALLET = DEVICE_ADDRESS
const TARGET = '0x00000000000000000000000000000000000000c1'
const PAYEE = '0x00000000000000000000000000000000000000c2'
const FINNEY = 1_000_000_000_000_000n

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
const servers: AppServer[] = []

beforeAll(async () => {
  chain = await startSeriesChain()
  run = await launchAccountRig({ signMany: true, env: { ORIVON_TEST_ETH_RPC: chain.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  const installed = await installFrom(app, MANY_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  // The wallet holds an Account to the key it answered first for a path, so the key the device has is given before anything reads it.
  await giveDeviceKey(app, MANY_PRINCIPAL)
}, 180_000)

afterEach(() => {
  chain.hold = false
  chain.release()
})

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await chain?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Four bytes that tell the calls of one case from the calls of every other, since the chain is one for the whole run. */
const dataOf = (scene: number, call: number): `0x${string}` => `0x${scene.toString(16).padStart(2, '0')}${call.toString(16).padStart(2, '0')}beef`

/** Answers the question of a wallet code with the installed Account, picked among those that could answer, and Allow on this site. */
async function allowWithTheAccount (): Promise<void> {
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
}

/** A page of its own origin, connected through the ordinary question as a dApp's `eth_requestAccounts` asks it. */
async function dapp (): Promise<Dapp> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
  servers.push(server)
  const where: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }
  const connecting = request(where, 'eth_requestAccounts')
  await allowWithTheAccount()
  expect(await connecting).toEqual({ ok: true, result: [ADDRESS] })
  return where
}

/** How many times the Account was asked for signatures, in one call for several and one request at a time. */
const askedOf = async (): Promise<{ many: number, one: number }> => ({ many: (await askedMany(app, MANY_PRINCIPAL)).length, one: (await askedOne(app, MANY_PRINCIPAL)).length })

/** Plays the Account's device for the call the Account is asked next after `since`: signs each request it was sent, in one answer for the several of a call and one at a time otherwise. Returns the payload types asked. */
async function deviceSignsNext (since: { many: number, one: number }): Promise<string[]> {
  expect(await waitFor(async () => { const now = await askedOf(); return now.many > since.many || now.one > since.one }, 30_000), 'the Account was never asked for a signature').toBe(true)
  if ((await askedMany(app, MANY_PRINCIPAL)).length > since.many) {
    const requests = await waitAskedMany(app, MANY_PRINCIPAL, since.many + 1)
    await answerMany(app, MANY_PRINCIPAL, requests.map(deviceSigns))
    return requests.map((request) => request.payloadType)
  }
  const [asked] = (await askedOne(app, MANY_PRINCIPAL)).slice(since.one)
  if (asked === undefined) throw new Error('the Account was asked for no signature')
  await answerOne(app, MANY_PRINCIPAL, deviceSigns(asked))
  return [asked.payloadType]
}

/** viem's wallet client over the page's own `window.ethereum.request`: its requests are the ones viem builds, and an error is read from its code as viem reads it. */
function viemOf (where: Dapp): WalletClient {
  return createWalletClient({
    account: ADDRESS,
    chain: mainnet,
    transport: custom({
      request: async ({ method, params }: { method: string, params?: unknown }) => {
        const reply = await request(where, method, params)
        if (reply.ok) return reply.result
        throw Object.assign(new Error(reply.message ?? 'The request was refused.'), { code: reply.code })
      }
    })
  })
}

/** The error of a call viem refused, searched for the one that carries the code the wallet answered. */
const codeOf = async (call: Promise<unknown>): Promise<number | undefined> => {
  try {
    await call
  } catch (error) {
    return ((error as BaseError).walk?.((inner) => typeof (inner as { code?: unknown }).code === 'number') as { code?: number } | null)?.code
  }
  return undefined
}

const sentCount = async (count: number): Promise<void> => {
  expect(await waitFor(() => chain.sent.length === count, 30_000), `the node holds ${String(count)} transactions; it holds ${String(chain.sent.length)}`).toBe(true)
}

const minedOf = (transaction: SentTransaction): { block: number, status: number } => {
  const found = chain.mined.find((entry) => entry.tx.hash === transaction.hash)
  if (found === undefined) throw new Error(`${transaction.hash} is not in a block`)
  return found
}

it('[app:ethereum-send-calls-runs-as-a-series] answers that the browser is not atomic, to a connected site and its own address only', async () => {
  const where = await dapp()
  const viem = viemOf(where)

  expect(await viem.getCapabilities({ account: ADDRESS })).toEqual({ 1: { atomic: { status: 'unsupported' } } })
  expect(await viem.getCapabilities({ account: ADDRESS, chainId: 1 })).toEqual({ atomic: { status: 'unsupported' } })
  expect(await request(where, 'wallet_getCapabilities', [ADDRESS, ['0x89']])).toEqual({ ok: true, result: {} })
  expect(await request(where, 'wallet_getCapabilities', [PAYEE])).toEqual(refused(4100))

  // A page that was never connected is told nothing of what the browser does.
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>stranger</title>' } })
  servers.push(server)
  const stranger: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }
  expect(await request(stranger, 'wallet_getCapabilities', [ADDRESS])).toEqual(refused(4100))
  expect(await questionGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-send-calls-runs-as-a-series] refuses what EIP-5792 lists with its own codes before any question or sheet, and sends nothing', async () => {
  const where = await dapp()
  const viem = viemOf(where)
  const before = chain.sent.length
  const calls = [{ to: TARGET as Address, data: dataOf(1, 1) }, { to: TARGET as Address, data: dataOf(1, 2) }]
  const batch = (over: Record<string, unknown> = {}): unknown[] => [{ version: '2.0.0', from: ADDRESS, chainId: '0x1', atomicRequired: false, calls, ...over }]

  expect(await request(where, 'wallet_sendCalls', batch({ atomicRequired: true }))).toEqual(refused(5760))
  expect(await request(where, 'wallet_sendCalls', batch({ chainId: '0x89' }))).toEqual(refused(5710))
  expect(await request(where, 'wallet_sendCalls', batch({ capabilities: { paymasterService: { url: 'https://pay.example' } } }))).toEqual(refused(5700))
  expect(await request(where, 'wallet_sendCalls', batch({ calls: Array.from({ length: 9 }, (_, at) => ({ to: TARGET, data: dataOf(1, at) })) }))).toEqual(refused(5740))
  expect(await request(where, 'wallet_sendCalls', batch({ from: PAYEE }))).toEqual(refused(4100))
  expect(await request(where, 'wallet_sendCalls', batch({ calls: [{ data: dataOf(1, 3) }] }))).toEqual(refused(-32602))
  expect(await request(where, 'wallet_sendCalls', batch({ chainId: '0x01' }))).toEqual(refused(-32602))
  // An optional capability the browser lacks is left out: the request is then asked of the person (the next test answers it), so it is not sent here.

  // viem reads the same codes as its own errors.
  expect(await codeOf(viem.sendCalls({ calls, forceAtomic: true }))).toBe(5760)
  expect(await codeOf(viem.sendCalls({ calls: Array.from({ length: 9 }, (_, at) => ({ to: TARGET as Address, data: dataOf(1, at) })) }))).toBe(5740)

  expect(await questionGone(app)).toBe(true)
  expect(await confirmGone(app)).toBe(true)
  expect(chain.sent.length).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-send-calls-runs-as-a-series] asks once and shows one sheet for three calls from viem, sends them in order each after the one before is in a block, and reads them back by id', async () => {
  const where = await dapp()
  const viem = viemOf(where)
  const first = chain.nonceOf(WALLET)
  const before = chain.sent.length
  const calls = [
    { to: TARGET as Address, data: dataOf(2, 1), value: FINNEY },
    { to: PAYEE as Address, value: FINNEY },
    { to: TARGET as Address, data: dataOf(2, 3) }
  ]

  chain.hold = true
  const asked = await askedOf()
  const sending = viem.sendCalls({ calls })
  const said = await answerAndRead(app, 'Allow on this site')
  expect([said.message, ...said.choices].join(' ')).toMatch(/series of Ethereum transactions/i)
  const sheet = await waitConfirm(app)
  const read = await readSeries(sheet)
  // One sheet reads the whole batch: the shell's totals, then each call as a step, with no words of the site since EIP-5792 has none.
  expect(read.totals.headline).toBe('Send 3 transactions in a row')
  expect(read.totals.rows).toEqual(expect.arrayContaining(['Steps: 3', `Nonces: ${String(first)} to ${String(first + 2)}`]))
  expect(read.steps.map((step) => step.number)).toEqual(['1', '2', '3'])
  expect(read.steps.every((step) => step.site === null && step.checks.length === 0)).toBe(true)
  expect(chain.sent.length).toBe(before)
  await pressConfirm(sheet)
  // The Account is asked once for the three transactions, as one call, and signs nothing before it is.
  expect(await deviceSignsNext(asked)).toEqual(['eth-transaction', 'eth-transaction', 'eth-transaction'])
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  // Once as one call for the three, and never a request for each transaction.
  expect(await askedOf(), 'the Account was asked once for the series, not once for each transaction').toEqual({ many: asked.many + 1, one: asked.one })

  const { id } = await sending
  expect(id).toMatch(/^0x[0-9a-f]+$/)
  expect(id.length).toBeLessThanOrEqual(8194)

  // The first transaction is out and not in a block, so nothing else is sent: the batch is pending and holds no receipt yet.
  await sentCount(before + 1)
  expect(await viem.getCallsStatus({ id })).toMatchObject({ statusCode: 100, status: 'pending', atomic: false, chainId: 1, receipts: [] })
  const stepOne = chain.release(1)[0]
  await sentCount(before + 2)
  expect(chain.sent[before + 1]?.headWhenSent).toBeGreaterThanOrEqual(stepOne?.block ?? Infinity)
  expect((await viem.getCallsStatus({ id })).receipts?.map((receipt) => receipt.transactionHash)).toEqual([chain.sent[before]?.hash])
  const stepTwo = chain.release(1)[0]
  await sentCount(before + 3)
  expect(chain.sent[before + 2]?.headWhenSent).toBeGreaterThanOrEqual(stepTwo?.block ?? Infinity)
  chain.release()

  const done = await viem.waitForCallsStatus({ id, pollingInterval: 1000, timeout: 90_000 })
  expect(done).toMatchObject({ statusCode: 200, status: 'success', atomic: false, chainId: 1 })
  const sent = chain.sent.slice(before)
  expect(done.receipts?.map((receipt) => receipt.transactionHash)).toEqual(sent.map((transaction) => transaction.hash))
  expect(done.receipts?.map((receipt) => ({ status: receipt.status, block: Number(receipt.blockNumber) }))).toEqual(sent.map((transaction) => ({ status: 'success', block: minedOf(transaction).block })))

  // What was signed is what the sheet said, from this account, the nonces in a row, each handed to the node once, and no call carried gas, a fee or a nonce of the site's.
  expect(sent.map((transaction) => transaction.nonce)).toEqual([first, first + 1, first + 2])
  expect(sent.map((transaction) => transaction.to)).toEqual([TARGET, PAYEE, TARGET])
  expect(sent.map((transaction) => transaction.data)).toEqual([dataOf(2, 1), '0x', dataOf(2, 3)])
  expect(sent.map((transaction) => transaction.value)).toEqual([FINNEY, FINNEY, 0n])
  expect(new Set(sent.map((transaction) => transaction.from))).toEqual(new Set([WALLET]))
  expect(sent.every((transaction) => chain.sendCounts.get(transaction.raw) === 1)).toBe(true)

  // No more than the one sheet and the one question were drawn, and the page was handed no signed byte.
  expect(await confirmGone(app)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  for (const transaction of sent) expect(JSON.stringify(done, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value)).not.toContain(transaction.raw.slice(2, 42))
  expect(mainOutput(app)).not.toMatch(/ethereum-send-calls: /)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-send-calls-runs-as-a-series] answers a Reject as 4001 and sends nothing, then reads a step that reverted as the status the EIP gives it, with its receipt', async () => {
  const where = await dapp()
  const viem = viemOf(where)
  const first = chain.nonceOf(WALLET)
  const before = chain.sent.length
  const unasked = await askedOf()

  const rejected = codeOf(viem.sendCalls({ calls: [{ to: TARGET as Address, data: dataOf(3, 1) }, { to: TARGET as Address, data: dataOf(3, 2) }] }))
  await answerAndRead(app, 'Allow on this site')
  await pressReject(await waitConfirm(app))
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await rejected).toBe(4001)
  expect(chain.sent.length).toBe(before)
  expect(chain.nonceOf(WALLET)).toBe(first)
  // The Account was never asked for a signature of what the person rejected.
  expect(await askedOf()).toEqual(unasked)

  // The second call reverts: the series stops there, the third is never sent, and the batch is a partial failure (600) whose receipts hold both transactions that reached a block.
  chain.reverts.add(dataOf(3, 4))
  const asked = await askedOf()
  const reverting = viem.sendCalls({ calls: [{ to: TARGET as Address, data: dataOf(3, 3) }, { to: TARGET as Address, data: dataOf(3, 4) }, { to: TARGET as Address, data: dataOf(3, 5) }] })
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  await deviceSignsNext(asked)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  const { id } = await reverting
  const ended = await viem.waitForCallsStatus({ id, pollingInterval: 1000, timeout: 90_000 })
  expect(ended).toMatchObject({ statusCode: 600, status: 'failure', atomic: false })
  expect(ended.receipts?.map((receipt) => receipt.status)).toEqual(['success', 'reverted'])
  expect(chain.sent.slice(before).map((transaction) => transaction.data)).toEqual([dataOf(3, 3), dataOf(3, 4)])
  expect(chain.nonceOf(WALLET)).toBe(first + 2)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-send-calls-runs-as-a-series] answers a status only to the origin that sent the batch, and takes the id a site chose, once', async () => {
  const where = await dapp()
  const viem = viemOf(where)
  const before = chain.sent.length

  const asked = await askedOf()
  const sending = viem.sendCalls({ calls: [{ to: TARGET as Address, data: dataOf(4, 1) }], id: 'order-7' })
  await answerAndRead(app, 'Allow on this site')
  await pressConfirm(await waitConfirm(app))
  await deviceSignsNext(asked)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await sending).toEqual({ id: 'order-7' })
  expect(await request(where, 'wallet_sendCalls', [{ version: '2.0.0', id: 'order-7', from: ADDRESS, chainId: '0x1', atomicRequired: false, calls: [{ to: TARGET, data: dataOf(4, 2) }] }])).toEqual(refused(5720))
  const done = await viem.waitForCallsStatus({ id: 'order-7', pollingInterval: 1000, timeout: 90_000 })
  expect(done).toMatchObject({ statusCode: 200, id: 'order-7' })
  expect(chain.sent.length).toBe(before + 1)

  // The browser's own id is read back by the origin that was given it, and the wallet has no place a page can open to show a batch.
  const askedSecond = await askedOf()
  const second = viem.sendCalls({ calls: [{ to: TARGET as Address, data: dataOf(4, 3) }] })
  await pressConfirm(await waitConfirm(app))
  await deviceSignsNext(askedSecond)
  const { id: given } = await second
  expect(await viem.waitForCallsStatus({ id: given, pollingInterval: 1000, timeout: 90_000 })).toMatchObject({ statusCode: 200 })
  expect(await request(where, 'wallet_showCallsStatus', [given])).toEqual(refused(4200))
  expect(await request(where, 'wallet_getCallsStatus', ['0x00'])).toEqual(refused(5730))

  // Another origin that holds the series group itself, having sent a batch of its own, is told the batch is not known, whether it asks by the site's id or by the one the
  // browser gave: the browser's own record answers its owner alone.
  const other = await dapp()
  const askedOther = await askedOf()
  const sendingOther = viemOf(other).sendCalls({ calls: [{ to: TARGET as Address, data: dataOf(4, 4) }] })
  await answerAndRead(app, 'Allow on this site')
  await pressConfirm(await waitConfirm(app))
  await deviceSignsNext(askedOther)
  const { id: foreign } = await sendingOther
  expect(await viemOf(other).waitForCallsStatus({ id: foreign, pollingInterval: 1000, timeout: 90_000 })).toMatchObject({ statusCode: 200 })
  for (const id of ['order-7', given]) expect(await request(other, 'wallet_getCallsStatus', [id]), id).toEqual(refused(5730))
  expect(await request(other, 'wallet_showCallsStatus', [given])).toEqual(refused(5730))
}, QA_TEST_TIMEOUT_MS * 2)
