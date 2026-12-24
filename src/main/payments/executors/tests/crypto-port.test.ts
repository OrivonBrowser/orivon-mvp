// The one sender over the money of a Crypto: how often it is asked what took the coins of a send, whose word on that is believed, and what silence is. The last cases run the Bitcoin Crypto's own
// functions over a fake network.
import { hex } from '@scure/base'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { secp256k1 } from '@noble/curves/secp256k1'
import { describe, expect, it } from 'vitest'
import { coin, money as btcMoneyOver, outpoint, PAYEE, STRANGER_KEY, world as btcWorld } from '../../../../packages/wallet/btc/money/tests/rig.js'
import type { Coin } from '../../../../packages/wallet/btc/money/tests/rig.js'
import { BIP84, privateKeyAt } from '../../../../../test/support/bitcoin-test-wallet.js'
import { CRYPTO_REQUIRES } from '../../../wallet/builtins.js'
import type { CryptoRequires } from '../../../../wallet/crypto.js'
import { createCryptoMoney } from '../../../wallet/crypto-money.js'
import type { Answer, CryptoMoney, Looked } from '../../../wallet/crypto-money.js'
import { abandonTransfer, advanceTransfer } from '../chain-transfer.js'
import type { TransferDeps } from '../chain-transfer.js'
import { createCryptoPort } from '../crypto-port.js'
import type { CryptoPortDeps } from '../crypto-port.js'
import { createGraces, REFUSAL_GRACE_MS, SPEND_READ_STEP_MS } from '../executor.js'
import type { LegState } from '../executor.js'
import { createPlaceLedger } from '../place-ledger.js'
import { createUnresolvedSends } from '../unresolved-sends.js'
import type { UnresolvedSends } from '../unresolved-sends.js'

const NOW = 1_800_000_000_000
const signal = new AbortController().signal

function spendOf (funds: Coin, amount: bigint): { readonly txid: string, readonly raw: Uint8Array } {
  const key = privateKeyAt(BIP84(0))
  const tx = new Transaction()
  tx.addInput({ txid: funds.txid, index: 0, witnessUtxo: { script: p2wpkh(secp256k1.getPublicKey(key, true)).script, amount: BigInt(funds.sats) } })
  tx.addOutput({ script: p2wpkh(STRANGER_KEY).script, amount })
  tx.sign(key)
  tx.finalize()
  return { txid: tx.id, raw: tx.extract() }
}

const funds = coin(100_000)
const mine = spendOf(funds, 50_000n)
const other = spendOf(funds, 40_000n)
const legOf = (sent: typeof mine): LegState => ({ executor: 'facilitator-channel', phase: 'signed', network: 'bitcoin', payer: 'https://shop.eth', from: funds.address, signedHex: hex.encode(sent.raw), txid: sent.txid, spends: [outpoint(funds)], expected: { kind: 'bitcoin', to: PAYEE, amount: '50000' }, code: 'BTC_0_1', move: { kind: 'transfer', asset: 'BTC', to: PAYEE, amount: '50000' }, signedAt: NOW })
const COINS = legOf(mine)
const PLACED: LegState = { ...COINS, network: 'ethereum', chainId: 11_155_111, nonce: 7, code: 'ETH_0_1', from: '0xpayer', expected: { kind: 'ether', to: 'payee', amount: '5' } }

type Look = Parameters<CryptoMoney['look']>
interface Rig { readonly deps: TransferDeps, readonly looks: Look[], readonly clock: { now: number }, readonly says: { look: Answer<Looked>, sent: 'sent' | 'refused' | 'unknown' | 'unsent' }, readonly ledger: UnresolvedSends, readonly places: unknown[][] }

function rig (over: { readonly money?: CryptoMoney, readonly send?: CryptoPortDeps['send'] } = {}): Rig {
  const clock = { now: NOW }
  const graces = createGraces(() => clock.now, () => clock.now)
  const ledger = createUnresolvedSends(() => {})
  const looks: Look[] = []
  const places: unknown[][] = []
  const says: Rig['says'] = { look: { ok: true, value: { state: 'none', proven: false } }, sent: 'sent' }
  const fake: ReturnType<CryptoPortDeps['money']> = over.money ?? {
    by: { id: 'c', name: 'Some Crypto' },
    look: async (...asked) => { looks.push(asked); return says.look },
    place: async (...asked) => { places.push(asked); return { ok: true, value: { key: 'eip155:11155111', next: 9 } } }
  }
  return { deps: { now: () => clock.now, graces, port: createCryptoPort({ send: over.send ?? (async () => says.sent), money: () => fake, graces, unresolved: ledger }), places: createPlaceLedger(() => clock.now), unresolved: ledger }, looks, clock, says, ledger, places }
}
const taken = (by?: string): Answer<Looked> => ({ ok: true, value: { state: 'replaced', proven: false, ...(by === undefined ? {} : { by }) } })
const shownOnly = (looks: readonly Look[]): Array<boolean | undefined> => looks.map((each) => each[3])

describe('what took the coins of a send', () => {
  it('is never asked inside the grace, and then at most once in five minutes', async () => {
    const r = rig()
    let leg = await advanceTransfer(r.deps, COINS, signal, { resend: false })
    expect(shownOnly(r.looks)).toEqual([true])
    r.looks.length = 0
    r.clock.now += REFUSAL_GRACE_MS + 1
    for (const step of [0, 1_000, SPEND_READ_STEP_MS - 1_001, 1]) {
      r.clock.now += step
      leg = await advanceTransfer(r.deps, leg, signal, { resend: false })
    }
    expect(shownOnly(r.looks)).toEqual([false, true, true, false])
  })

  it('is asked no more often of a Crypto that does not answer', async () => {
    const r = rig()
    const leg = await advanceTransfer(r.deps, COINS, signal, { resend: false })
    r.looks.length = 0
    r.clock.now += REFUSAL_GRACE_MS + 1
    r.says.look = { ok: false, reason: 'unavailable' }
    for (let at = 0; at < 3; at += 1) expect(await advanceTransfer(r.deps, leg, signal, { resend: false })).toBe(leg)
    expect(shownOnly(r.looks)).toEqual([false, true, true])
  })

  it('is never asked of a leg with a place in line, whose place is asked of its own chain', async () => {
    const r = rig()
    await advanceTransfer(r.deps, PLACED, signal)
    r.clock.now += REFUSAL_GRACE_MS + 1
    await advanceTransfer(r.deps, PLACED, signal)
    expect(shownOnly(r.looks).every((only) => only === true)).toBe(true)
    expect(await r.deps.port.next(PLACED, signal)).toBe(9)
    expect(r.places[0]?.[0]).toEqual({ name: 'signTransaction', args: [{ chainId: 11_155_111 }] })
    expect(await r.deps.port.next({ ...PLACED, chainId: 1 }, signal)).toBeUndefined()
    expect(await r.deps.port.next(COINS, signal)).toBeUndefined()
  })

  it('ends the send when it is a transaction this wallet does not know, or one of its own that a node showed', async () => {
    for (const shown of [false, true]) {
      const r = rig()
      if (shown) r.ledger.track({ ...legOf(other), phase: 'confirming' }, true)
      const leg = await advanceTransfer(r.deps, COINS, signal, { resend: false })
      r.clock.now += REFUSAL_GRACE_MS + 1
      r.says.look = taken(other.txid)
      expect(await advanceTransfer(r.deps, leg, signal, { resend: false })).toMatchObject({ phase: 'failed', ending: 'superseded' })
    }
  })

  it('ends nothing when it is one of this wallet\'s own that no node showed, the send itself, or not named', async () => {
    for (const by of [other.txid, COINS.txid, undefined]) {
      const r = rig()
      r.ledger.track({ ...legOf(other), phase: 'broadcast' }, true)
      const leg = await advanceTransfer(r.deps, COINS, signal, { resend: false })
      r.clock.now += REFUSAL_GRACE_MS + 1
      r.says.look = taken(by)
      expect(await advanceTransfer(r.deps, leg, signal, { resend: false }), String(by)).toBe(leg)
    }
  })
})

describe('a Crypto that says nothing', () => {
  it('ends no leg, first send or later, for no Crypto at all as for one that is silent', async () => {
    for (const leg of [COINS, PLACED]) {
      const r = rig()
      const gone = { ...r.deps, port: createCryptoPort({ send: async () => 'unsent', money: () => undefined, graces: r.deps.graces }) }
      r.says.look = { ok: false, reason: 'failed' }
      r.says.sent = 'unknown'
      r.clock.now += 200 * REFUSAL_GRACE_MS * 10
      expect(await advanceTransfer(gone, leg, signal)).toBe(leg)
      expect(await abandonTransfer(gone, leg, signal)).toBeUndefined()
      expect((await advanceTransfer(r.deps, leg, signal)).phase).toBe('signed')
    }
  })

  it('says of a block nobody checked how deep it is only beside a read a node proved, and the browser alone says how deep is enough', async () => {
    const r = rig()
    const seen = async (value: object): Promise<unknown> => {
      r.says.look = { ok: true, value: { state: 'mined', proven: false, block: 7, ...value } }
      return await r.deps.port.look(PLACED, signal)
    }
    expect(await seen({ have: 64, need: 1, partlyProven: true })).toEqual({ state: 'mined', proven: false, buried: 64 })
    expect(await seen({ have: 64, need: 1 })).toEqual({ state: 'mined', proven: false })
    const { move: _none, ...carried } = { ...PLACED, chainId: 1 }
    const move = { kind: 'transfer', asset: 'ETH', to: '0x01', amount: '1' } as const
    for (const [value, phase] of [[{ have: 64, need: 1, partlyProven: true }, 'done'], [{ have: 63, need: 1, partlyProven: true }, 'broadcast'], [{ have: 900, need: 1 }, 'broadcast']] as const) {
      await seen(value)
      expect(await advanceTransfer(r.deps, { ...carried, move }, signal, { send: false }), JSON.stringify(value)).toMatchObject({ phase })
      // What a facilitator carries on is never paid on it.
      expect((await advanceTransfer(r.deps, carried, signal, { send: false })).phase).toBe('broadcast')
    }
  })

  it('has its words of a failure kept under its name, beside the browser\'s own', async () => {
    const r = rig()
    r.says.look = { ok: true, value: { state: 'failed', proven: true, words: 'the token did not move' } }
    expect(await r.deps.port.look(PLACED, signal)).toEqual({ state: 'failed', proven: true, said: { by: 'Some Crypto', words: 'the token did not move' } })
    expect(await advanceTransfer(r.deps, PLACED, signal)).toMatchObject({ phase: 'failed', failure: 'the transaction was mined and did not go through' })
  })
})

describe('over the Bitcoin Crypto\'s own functions', () => {
  it('sends the bytes once, waits for a block, and ends a send only once six blocks hold a transaction the person signed', async () => {
    const w = btcWorld([funds])
    const rules = btcMoneyOver(w)
    const asked: string[] = []
    const bytes: string[] = []
    const real = createCryptoMoney({
      code: 'BTC_0_1', by: { id: 'c', name: 'Bitcoin' }, requires: CRYPTO_REQUIRES['BTC_0_1'] as CryptoRequires, strike: (reason) => { throw new Error(reason) },
      call: async (fn, args) => { asked.push(fn); return await (rules[fn] as (...given: unknown[]) => Promise<unknown>)(...args) }
    })
    const r = rig({ money: real, send: async (state) => { bytes.push(state.signedHex); return 'sent' } })
    const sent = await advanceTransfer(r.deps, COINS, signal)
    expect(sent).toMatchObject({ phase: 'broadcast', broadcastAt: NOW })
    expect(bytes).toEqual([COINS.signedHex])
    r.clock.now += REFUSAL_GRACE_MS + 1
    w.confirmations.set(other.txid, { confirmations: 5, height: 1, raw: other.raw })
    w.outspends.set(outpoint(funds), { spent: true, txid: other.txid, height: 1, confirmations: 5 })
    expect((await advanceTransfer(r.deps, sent, signal, { resend: false })).phase).toBe('broadcast')
    w.outspends.set(outpoint(funds), { spent: true, txid: other.txid, height: 1, confirmations: 6 })
    r.clock.now += SPEND_READ_STEP_MS
    expect(await advanceTransfer(r.deps, sent, signal, { resend: false })).toMatchObject({ phase: 'failed', ending: 'superseded' })
    w.confirmations.set(mine.txid, { confirmations: 1, height: 2, raw: mine.raw })
    expect(await advanceTransfer(r.deps, sent, signal)).toMatchObject({ phase: 'done', delivered: '50000' })
    // The Crypto is asked what became of the bytes and nothing else: it has no function that sends.
    expect(new Set(asked)).toEqual(new Set(['look']))
  })
})
