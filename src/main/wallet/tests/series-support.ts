// What the tests of a site's series share: the steps a site asks for, the call that asks, a wait for the series to end, and a nonce door that records what it was asked.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { rulesOver } from '../../../packages/wallet/eth/tests/read-support.js'
import { createEthTold } from '../../../packages/wallet/eth/told/rules.js'
import type { Replaced } from './one-path-support.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import type { SeriesProgress } from '../series-store.js'
import type { SendOutcome, SiteNonceClaim, SiteNonceRequest, SiteNonces } from '../site-nonces.js'
import { INTEGRATION, MINED, SITE } from './wallet-fixture.js'
import type { FakeTab, WalletFixture } from './wallet-fixture.js'

export const CONTRACT = '0x7777777777777777777777777777777777777777'
export const OTHER_CONTRACT = '0x4444444444444444444444444444444444444444'
export const PAYEE = '0x3333333333333333333333333333333333333333'
export const PAYEE_TWO = '0x5555555555555555555555555555555555555555'
/** A call to a contract no reader of the wallet's own claims, the kind of step a site's flow is made of. */
export const UNKNOWN_CALL = hexToBytes(encodeFunctionData({ abi: parseAbi(['function deposit(uint256 amount)']), functionName: 'deposit', args: [1n] }).slice(2))
export const DEPOSIT_SELECTOR = toFunctionSelector('deposit(uint256)')
/** What a Web3 Score provider says `UNKNOWN_CALL` does. */
export const DEPOSIT: ScoreFunction = { selector: DEPOSIT_SELECTOR, signature: 'deposit(uint256)', params: ['amount'], does: 'Move {amount} into the pool', movesValue: true, grantsPower: false }
export const id = (address: string): string => `caip10:eip155:1:${address}`

/** A provider that explains `UNKNOWN_CALL` on `CONTRACT`: the sheet rates a call it explains lower than a call it cannot name. */
export function explainDeposits (fixture: WalletFixture): void {
  fixture.scores.set(id(CONTRACT), 3)
  fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [DEPOSIT] }])
}

/** `read` of the Crypto as its script runs it, with what the browser was told beside the bytes, which the fixture Crypto otherwise leaves out. */
export function toldRead (): { readonly read: Replaced } {
  const rules = rulesOver(() => { throw new Error('no chain') }, createEthTold().told)
  return { read: async (args) => await rules('read', ...args) }
}

/** `read` and `readMany` of the Crypto as its script runs it, with what the browser was told beside the bytes of each. */
export function toldReads (): { readonly read: Replaced, readonly readMany: Replaced } {
  const told = createEthTold()
  const rules = rulesOver((fn) => { if (fn === 'getBalance') return '0xffffffffffffffffff'; throw new Error('no chain') }, told.told, told.risk)
  return { read: async (args) => await rules('read', ...args), readMany: async (args) => await rules('readMany', ...args) }
}

export const transfer = (value = '0x16345785d8a0000'): { to: string, value: string, gas: number } => ({ to: PAYEE, value, gas: 21_000 })
export const call = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ to: CONTRACT, data: UNKNOWN_CALL, gas: 100_000, ...extra })
/** A call with no gas of its own, so that the wallet has to estimate it. */
export const callWithoutGas = (extra: Record<string, unknown> = {}): Record<string, unknown> => {
  const { gas: _gas, ...rest } = call(extra)
  return rest
}
export const seriesOf = (steps: readonly unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({ chainId: 1, steps, ...extra })

/** The site asks for the series on a tab, as the page of the site does. */
export async function sendSeries (fixture: WalletFixture, series: unknown, tab: FakeTab = fixture.newTab(1)): Promise<SeriesProgress> {
  return await fixture.call('ETH_0_1', 'sendSeries', [series], { tab }) as SeriesProgress
}

export const statusOf = async (fixture: WalletFixture, id: string, tab: FakeTab = fixture.newTab(1)): Promise<SeriesProgress | null> =>
  await fixture.call('ETH_0_1', 'seriesStatus', [id], { tab }) as SeriesProgress | null

/** Waits for the series of the site to be over: the state is neither `sending` nor `stopping`. It reads the record, not through the router, whose own budget a poll every few milliseconds would use up. */
export async function untilEnds (fixture: WalletFixture, id: string): Promise<SeriesProgress> {
  for (let turn = 0; turn < 600; turn += 1) {
    const status = fixture.series?.status(`${SITE}\n${SITE}`, id)
    if (status !== undefined && status.state !== 'sending' && status.state !== 'stopping') return status
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('the series did not end')
}

/** A reply of the fixture's node that answers `answers` for the functions named and the fixture's own for the rest; an answer that is a function is called with the arguments. */
export function nodeAnswers (fixture: WalletFixture, answers: Record<string, unknown | ((args: readonly unknown[]) => unknown)>): void {
  const before = fixture.reply.eth
  fixture.reply.eth = (fn, args) => {
    if (!Object.hasOwn(answers, fn)) return before(fn, args)
    const answer = answers[fn]
    return typeof answer === 'function' ? (answer as (given: readonly unknown[]) => unknown)(args) : answer
  }
}

export const rowOf = (rows: ReadonlyArray<{ readonly label: string, readonly value: string }>, label: string): string | undefined => rows.find((row) => row.label === label)?.value

/** A nonce door that records every claim and every end it is told, and hands out what the test wants: the node's count, or a place that replaces another transaction. */
export interface RecordingDoor extends SiteNonces {
  readonly claims: SiteNonceRequest[]
  readonly signed: Array<Uint8Array | undefined>
  readonly unsigned: number[]
  readonly told: Array<{ readonly raw: Uint8Array, readonly outcome: SendOutcome }>
}

export function recordingDoor (options: { readonly replacesAt?: number } = {}): RecordingDoor {
  const claims: SiteNonceRequest[] = []
  const signed: Array<Uint8Array | undefined> = []
  const unsigned: number[] = []
  const told: RecordingDoor['told'] = []
  return {
    claims,
    signed,
    unsigned,
    told,
    claim: async (request): Promise<SiteNonceClaim> => {
      const at = claims.length
      claims.push(request)
      const nonce = request.given ?? await request.latest()
      return { nonce, ahead: 0, replaces: request.given !== undefined && request.given === options.replacesAt, signed: (raw) => { signed[at] = raw }, confirmed: () => {}, unsigned: () => { unsigned.push(at) } }
    },
    sent: (_address, raw, outcome) => { told.push({ raw, outcome }) }
  }
}

/** What an integration of the person's asks of the wallet to store files for a site: a plan of the steps the library planned, as `sendPlan` takes it, on the tab of the site. */
export const storagePlan = (planned: ReadonlyArray<{ readonly to: string, readonly data: Uint8Array, readonly gas: number }>): Record<string, unknown> =>
  ({ chainId: 1, steps: planned.map(({ to, data, gas }) => ({ to, data, gas })) })

export interface StoredPlan {
  /** What the wallet sent to the fixture's node, in the order it was sent: the transactions the Account signed. */
  readonly sent: Uint8Array[]
  /** The wallet's answer to the call: the plan's record when it was signed, or the code it was refused with. */
  readonly answer: SeriesProgress | string
}

/**
 * Asks, as an integration for the site on tab 4, the plan the library made, lets the fixture's node mine every transaction at once, and waits for the plan to end. What the
 * Account signed is what reached the node, so `sent` is the signed series.
 */
export async function storeAsIntegration (fixture: WalletFixture, planned: ReadonlyArray<{ readonly to: string, readonly data: Uint8Array, readonly gas: number }>): Promise<StoredPlan> {
  const sent: Uint8Array[] = []
  nodeAnswers(fixture, {
    sendRawTransaction: (args: readonly unknown[]) => { sent.push(args[0] as Uint8Array); return `0x${bytesToHex(args[0] as Uint8Array).slice(-64)}` },
    getTransactionReceipt: MINED,
    getCode: new Uint8Array(0)
  })
  let progress: SeriesProgress
  try {
    progress = await fixture.call('ETH_0_1', 'sendPlan', [storagePlan(planned)], { caller: INTEGRATION, onBehalfOf: SITE, sender: 4 }) as SeriesProgress
  } catch (error) {
    return { sent, answer: (error as { code?: string }).code ?? String(error) }
  }
  for (let turn = 0; turn < 600; turn += 1) {
    const status = fixture.series?.status(`${INTEGRATION}\n${SITE}`, progress.id)
    if (status !== undefined && status.state !== 'sending' && status.state !== 'stopping') return { sent, answer: status }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('the plan did not end')
}
