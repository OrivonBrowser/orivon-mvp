// The rig of the tests of a site's transaction among the payments of its address: the wallet over a ledger of its own, a node whose count and pool a test moves, and a clock
// that moves only when a test says.
import { hexToBytes, serializeTransaction } from 'viem'
import { vi } from 'vitest'
import { readSignedTransaction } from '../../../../test/support/signed-transactions.js'
import { ETH_ADDRESS_0, SITE, walletFixture } from '../../wallet/tests/wallet-fixture.js'
import { lineOf } from '../../wallet/site-nonces.js'
import type { Follow, SiteNonceRequest, SiteNonces } from '../../wallet/site-nonces.js'
import { holdLeg, keyOfLeg } from '../executors/place-holds.js'
import { AddressHeldError } from '../executors/executor.js'
import type { RequestHold } from '../executors/executor.js'
import { createPlaceLedger, PROBE_EVERY_MS } from '../executors/place-ledger.js'
import { createSiteNonces } from '../site-nonces.js'

export const KEY = keyOfLeg({ chainId: 1, from: ETH_ADDRESS_0 })
export const PAYEE = '0x1111111111111111111111111111111111111111'
export const site = { to: PAYEE, value: '0x16345785d8a0000' }

export const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
export const nonceOf = (raw: unknown): number | undefined => readSignedTransaction(raw as Uint8Array)?.nonce
export const txidOf = (raw: unknown): string => readSignedTransaction(raw as Uint8Array)?.txid ?? ''
/**
 * The bytes of a transaction at `nonce` that pays `tip` to the miner: another tip is another transaction at the same nonce. The signature is a fixed one: the door and the ledger
 * take the nonce and the hash from the bytes and never ask who signed, and signing each of the hundreds of members a test places takes as long as the door takes to hold them.
 */
export const rawAt = (nonce: number, tip = 1_000_000_000n): Uint8Array =>
  hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce, to: PAYEE, value: 1n, gas: 21_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: tip }, { r: '0x01', s: '0x01', yParity: 0 }))
/** What the wallet asks the door for a transaction of the site from `address`: the next free nonce, or `given`, and one of a series that signs now and sends later when `series`. The node counts 7. */
export const claimOf = (address: string, given?: number, series = false): SiteNonceRequest => ({
  line: lineOf('eip155:1', address),
  origin: SITE,
  address,
  latest: async () => 7,
  signal: new AbortController().signal,
  waiting: () => {},
  ...series ? { sendsLater: true as const } : {},
  ...given === undefined ? {} : { given }
})

/** Whether `work`, a payment that begins now, is still waiting for the address after a moment. */
export const waits = async (work: Promise<unknown>): Promise<boolean> => await Promise.race([work.then(() => false, () => false), later(30).then(() => true)])

/** The request of a site that nobody has answered which `work`, a payment that begins now, was told holds the address; undefined when it began, or waited, or was told otherwise. */
export const requestTold = async (work: Promise<unknown>): Promise<RequestHold | undefined> =>
  await work.then(() => undefined, (error: unknown) => error instanceof AddressHeldError ? error.request : undefined)

/** A clock and a timer that a test moves, so that nothing waits in real time. */
export function fakeTime (start = 1_000) {
  let now = start
  const pending = new Set<{ readonly at: number, readonly fire: () => void }>()
  return {
    now: () => now,
    after: (ms: number, fire: () => void): (() => void) => {
      const entry = { at: now + ms, fire }
      pending.add(entry)
      return () => { pending.delete(entry) }
    },
    advance (ms: number): void {
      now += ms
      for (const entry of [...pending]) if (entry.at <= now) { pending.delete(entry); entry.fire() }
    }
  }
}

/** The wallet over a ledger of its own, the node counting `count` transactions of the address at the latest block, and one tab of the site. */
export async function world (count = 7) {
  const time = fakeTime()
  const ledger = createPlaceLedger(time.now, time.after)
  const doorLogs: string[] = []
  /** The node: its count at the latest block, the transactions it knows that no block has, whether it answers the door's own reads, who those reads were made for, and what a count waits for before it answers. */
  const node = { count, pool: new Set<string>(), down: false, origins: [] as string[], stall: undefined as (() => Promise<void>) | undefined }
  const door = createSiteNonces(ledger, { log: (message) => { doorLogs.push(message) } })
  /** How the door asks the node about a transaction of the site at `origin`, as the wallet's Crypto answers it. */
  const followOf = (origin: string): Follow => ({
    count: async () => { node.origins.push(origin); await node.stall?.(); if (node.down) throw new Error('down'); return node.count },
    look: async (id) => { if (node.down) throw new Error('down'); return node.pool.has(id) ? 'known' : 'none' }
  })
  const seen = { claims: 0, unsigned: 0, signed: 0 }
  /** The door the wallet is given, which counts what the wallet asks of it. */
  const nonces: SiteNonces = {
    claim: async (request) => {
      seen.claims += 1
      const claim = await door.claim({ ...request, follow: followOf(request.origin) })
      return { ...claim, signed: (raw, id) => { seen.signed += 1; claim.signed(raw, id ?? (raw === undefined ? undefined : readSignedTransaction(raw)?.txid)) }, unsigned: () => { seen.unsigned += 1; claim.unsigned() } }
    },
    sent: (address, raw, outcome) => { door.sent(address, raw, outcome) }
  }
  const fixture = await walletFixture({ nonces })
  const base = fixture.reply.eth
  fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? node.count : base(fn, args)
  const tab = fixture.newTab(1)
  // The first call of a session unlocks the Account, which takes a while: do it before a test measures a deadline.
  await fixture.call('ETH_0_1', 'getAddresses', [], { tab })
  const send = async (transaction: Record<string, unknown> = site): Promise<unknown> => await fixture.call('ETH_0_1', 'signTransaction', [transaction], { tab })
  /** What a payment that begins now would take as its place: the ledger's floor, after the earlier runs and the holds. */
  const payment = async (): Promise<number> => await ledger.exclusive(KEY, async (floor) => Math.max(node.count, floor))
  /** A payment leg signed and sent at `nonce` that no block shows yet, held as every executor holds it. */
  const inFlight = (nonce: number): void => {
    ledger.take(KEY, nonce)
    holdLeg(ledger, { chainId: 1, from: ETH_ADDRESS_0, nonce, txid: `0x${String(nonce).padStart(64, '0')}`, signedAt: time.now(), broadcastAt: time.now() }, time.now())
  }
  /** A payment inside its turn: it read the nonce it will sign at and has not taken it, as while the sheet of its signature is open. `finish` signs, takes the nonce and holds it. */
  const insideTurn = async () => {
    let finish: () => void = () => {}
    const gate = new Promise<void>((resolve) => { finish = resolve })
    const read: { nonce: number | undefined } = { nonce: undefined }
    const done = ledger.exclusive(KEY, async (floor) => {
      const nonce = Math.max(node.count, floor)
      read.nonce = nonce
      await gate
      ledger.take(KEY, nonce)
      holdLeg(ledger, { chainId: 1, from: ETH_ADDRESS_0, nonce, txid: `0x${String(nonce).padStart(64, '0')}`, signedAt: time.now() }, time.now())
      return nonce
    })
    await later(10)
    return { read, signs: async (): Promise<number> => { finish(); return await done } }
  }
  /** The node learns of signed bytes that no block shows yet: a pool holds them. */
  const pool = (raw: unknown): void => { node.pool.add(txidOf(raw)) }
  /** A block shows signed bytes: the count passes their nonce and the pool no longer holds them. */
  const mine = (raw: unknown): void => { node.pool.delete(txidOf(raw)); node.count = Math.max(node.count, (nonceOf(raw) ?? 0) + 1) }
  return { time, ledger, door: nonces, fixture, node, tab, send, payment, inFlight, insideTurn, pool, mine, seen, doorLogs }
}

export type World = Awaited<ReturnType<typeof world>>

/** Moves the clock `ms` forward as often as the ledger asks the node, giving what waits a moment to ask after each step. */
export async function pass (w: World, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= PROBE_EVERY_MS) {
    w.time.advance(Math.min(PROBE_EVERY_MS, left))
    await later(5)
  }
}

/** Makes the page leave the moment the Account has signed: after the key was used and before the wallet answers. */
export function leaveAfterSigning (w: World, gone: AbortController): void {
  const { account } = w.fixture
  w.fixture.operate.mockRestore()
  const original = account.accountOperate.bind(account)
  vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => {
    const answer = await original(...args)
    gone.abort()
    return answer
  })
}
