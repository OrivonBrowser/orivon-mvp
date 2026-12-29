// The one sender over a port that answers what a coin's Crypto may answer, for a leg with a numbered place in line and for one that spends coins: which answers may end a leg, and which never do. The
// same rules run over each coin's own chain in `coins-transfer.test.ts`, `bitcoin-held.test.ts`, `bitcoin-unresolved.test.ts` and `let-go-places.test.ts`.
import { describe, expect, it } from 'vitest'
import type { ChainPort, Seen, SendAnswer } from '../chain-port.js'
import { abandonTransfer, advanceTransfer, MEMPOOL_GIVE_UP_MS, watchTransfer } from '../chain-transfer.js'
import type { TransferDeps } from '../chain-transfer.js'
import { createGraces, REFUSAL_GRACE_MS } from '../executor.js'
import type { LegState } from '../executor.js'
import { createPlaceLedger } from '../place-ledger.js'

const NOW = 1_800_000_000_000
const signal = new AbortController().signal
const base = { executor: 'direct-transfer', phase: 'signed', payer: 'https://shop.eth', from: 'payer', signedHex: 'c0de', signedAt: NOW } as const
const PLACED: LegState = { ...base, network: 'ethereum', chainId: 1, nonce: 7, txid: `0x${'a'.repeat(64)}`, expected: { kind: 'ether', to: 'payee', amount: '5' } }
const COINS: LegState = { ...base, network: 'bitcoin', txid: 'b'.repeat(64), expected: { kind: 'bitcoin', to: 'payee', amount: '5' } }
const EACH: ReadonlyArray<readonly [string, LegState]> = [['a leg with a place in line', PLACED], ['a leg that spends coins', COINS]]

/** A sender whose port answers `sends` and `looks`, and what it was handed. */
function world (answers: { sent?: SendAnswer, seen?: Seen | undefined } = {}): { deps: TransferDeps, says: { sent: SendAnswer, seen: Seen | undefined }, bytes: string[], clock: { now: number } } {
  const clock = { now: NOW }
  const says = { sent: answers.sent ?? 'sent' as SendAnswer, seen: 'seen' in answers ? answers.seen : { state: 'none', proven: false } as Seen }
  const bytes: string[] = []
  const port: ChainPort = {
    send: async (state) => { bytes.push(state.signedHex); return says.sent },
    look: async () => says.seen,
    next: async () => 8
  }
  return { deps: { now: () => clock.now, graces: createGraces(() => clock.now, () => clock.now), port, places: createPlaceLedger(() => clock.now) }, says, bytes, clock }
}
const none: Seen = { state: 'none', proven: false }
const replaced: Seen = { state: 'replaced', proven: true }
const LATER = REFUSAL_GRACE_MS + 1

describe.each(EACH)('%s', (_kind, leg) => {
  it('is never ended by silence, however long it lasts: nobody could say what became of it', async () => {
    for (const sent of ['refused', 'unknown', 'sent', 'unsent'] as const) {
      const w = world({ sent, seen: undefined })
      let state = leg
      for (const after of [0, LATER, 2 * MEMPOOL_GIVE_UP_MS]) {
        w.clock.now = NOW + after
        state = await advanceTransfer(w.deps, state, signal)
        expect(['signed', 'broadcast'], sent).toContain(state.phase)
      }
      w.clock.now += LATER
      expect(await abandonTransfer(w.deps, leg, signal), sent).toBeUndefined()
    }
  })

  it('that was sent is not ended by a node that refuses its bytes while nobody can say what became of them', async () => {
    const w = world()
    const sent = await advanceTransfer(w.deps, leg, signal)
    Object.assign(w.says, { sent: 'refused', seen: undefined })
    w.clock.now += 2 * MEMPOOL_GIVE_UP_MS
    expect(await advanceTransfer(w.deps, sent, signal)).toBe(sent)
  })

  it('sends the bytes it holds and no others, every time', async () => {
    const w = world({ sent: 'unknown' })
    let state = await advanceTransfer(w.deps, leg, signal)
    expect(state).toMatchObject({ phase: 'signed', broadcastAt: NOW })
    w.clock.now += LATER
    state = await advanceTransfer(w.deps, state, signal)
    w.clock.now += LATER
    await advanceTransfer(w.deps, state, signal)
    expect(w.bytes).toEqual(['c0de', 'c0de', 'c0de'])
    expect(state).toMatchObject({ signedHex: 'c0de', txid: leg.txid })
  })

  it('is not ended by a send of unknown outcome, then refused, inside the grace', async () => {
    const w = world({ sent: 'unknown', seen: replaced })
    const tried = await advanceTransfer(w.deps, leg, signal)
    w.says.sent = 'refused'
    w.clock.now += REFUSAL_GRACE_MS - 1
    expect((await advanceTransfer(w.deps, tried, signal)).phase).toBe('signed')
  })

  it('sends nothing once its payment is dismissed', async () => {
    const w = world()
    expect(await advanceTransfer(w.deps, leg, AbortSignal.abort())).toBe(leg)
    expect(w.bytes).toEqual([])
  })
})

describe('a leg with a place in line', () => {
  it('is not ended by the count of its address having passed the place: only the network\'s refusal of the bytes, past the grace, ends it', async () => {
    const w = world({ sent: 'sent', seen: replaced })
    let state = await advanceTransfer(w.deps, PLACED, signal)
    w.clock.now += 2 * MEMPOOL_GIVE_UP_MS
    state = await advanceTransfer(w.deps, state, signal)
    expect(state).toMatchObject({ phase: 'broadcast', broadcastAt: w.clock.now })
    w.says.sent = 'refused'
    expect((await advanceTransfer(w.deps, state, signal)).phase).toBe('broadcast')
    w.clock.now += LATER
    expect(await advanceTransfer(w.deps, state, signal)).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
  })

  it('that a node showed is given a grace from then before a refusal and silence end it, however long ago it was sent', async () => {
    const w = world()
    let state = await advanceTransfer(w.deps, PLACED, signal)
    Object.assign(w.says, { seen: { state: 'known', proven: true } })
    w.clock.now += 3 * LATER
    state = await advanceTransfer(w.deps, state, signal)
    Object.assign(w.says, { sent: 'refused', seen: replaced })
    w.clock.now += 1_000
    expect((await advanceTransfer(w.deps, state, signal)).phase).not.toBe('failed')
    w.clock.now += LATER
    expect((await advanceTransfer(w.deps, state, signal)).phase).toBe('failed')
  })

  it('is judged by a block only when the answer was proved, or for a test network that is on', async () => {
    for (const state of ['mined', 'failed'] as const) {
      const w = world({ seen: { state, proven: false } })
      expect((await advanceTransfer(w.deps, PLACED, signal)).phase).toBe('broadcast')
      expect((await advanceTransfer({ ...w.deps, unproven: () => true }, PLACED, signal)).phase).toBe(state === 'mined' ? 'done' : 'failed')
      w.says.seen = { state, proven: true }
      expect((await advanceTransfer(w.deps, PLACED, signal)).phase).toBe(state === 'mined' ? 'done' : 'failed')
    }
  })
})

describe('a leg that spends coins', () => {
  it('is not ended by a refusal at any time, and is given up as one that may still arrive after three days', async () => {
    const w = world({ sent: 'refused', seen: none })
    let state = await advanceTransfer(w.deps, COINS, signal)
    expect(state).toMatchObject({ phase: 'signed', broadcastAt: NOW })
    w.clock.now = NOW + MEMPOOL_GIVE_UP_MS
    state = await advanceTransfer(w.deps, state, signal)
    expect(state.phase).toBe('signed')
    w.clock.now += 1
    const ended = await advanceTransfer(w.deps, state, signal)
    expect(ended).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
    w.says.seen = { state: 'known', proven: false }
    expect(await watchTransfer(w.deps, ended, signal)).toMatchObject({ phase: 'confirming', arrivedLate: true })
  })

  it('is ended when a coin it spends is proved taken, once the grace is over', async () => {
    const w = world({ sent: 'refused', seen: replaced })
    const state = await advanceTransfer(w.deps, COINS, signal)
    expect(state.phase).toBe('signed')
    w.clock.now += LATER
    expect(await advanceTransfer(w.deps, state, signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
  })
})

describe('bytes the browser handed to nobody', () => {
  it('are no send: a leg that spends coins is not stamped, is not sent twice in a step, and its three days still run out', async () => {
    const w = world({ sent: 'unknown' })
    const tried = await advanceTransfer(w.deps, COINS, signal)
    expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW })
    w.says.sent = 'unsent'
    let state = tried
    for (const after of [LATER, MEMPOOL_GIVE_UP_MS / 2, MEMPOOL_GIVE_UP_MS]) {
      w.clock.now = NOW + after
      state = await advanceTransfer(w.deps, state, signal)
      expect(state).toBe(tried)
    }
    expect(w.bytes).toHaveLength(4)
    w.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(await advanceTransfer(w.deps, state, signal)).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
  })

  it('leave a leg with a place in line as it was, however long it lasts', async () => {
    const w = world({ sent: 'unsent', seen: replaced })
    w.clock.now = NOW + 2 * MEMPOOL_GIVE_UP_MS
    expect(await advanceTransfer(w.deps, PLACED, signal)).toBe(PLACED)
  })
})
