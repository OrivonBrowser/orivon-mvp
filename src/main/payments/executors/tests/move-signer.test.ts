// What stands between a confirmed payment and its signature, over a Crypto that answers what a coin's may answer: which place a transaction takes, which answers refuse a payment, which only say that
// nobody could be asked, and what an earlier send that may still be mined does to a new payment. The ledger of places and the sends that are held are the real ones.
import { hex } from '@scure/base'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { secp256k1 } from '@noble/curves/secp256k1'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation } from '../../../../wallet/crypto.js'
import type { Answer, BuildContext, Built, Cost, CryptoMoney, Looked, Move, Place } from '../../../wallet/crypto-money.js'
import type { PayingSource } from '../../../wallet/paying-source.js'
import type { Seen } from '../chain-port.js'
import { createCryptoPort } from '../crypto-port.js'
import type { CryptoPort } from '../crypto-port.js'
import { createGraces, FeeNotCovered, FeeOutOfBounds, LegError, UnresolvedSendError } from '../executor.js'
import type { LegState, Payer } from '../executor.js'
import { costOf, FEE_RISEN_WORDS, signInLine, signOverCoins } from '../move-signer.js'
import type { Line, MoveOrder, MoveSignerDeps, SignedTransaction } from '../move-signer.js'
import { createPlaceLedger } from '../place-ledger.js'
import { ARRIVED_REFUSAL, createUnresolvedSends, NOT_REPLACING_REFUSAL, TAKEN_REFUSAL, UNRESOLVED_REFUSAL } from '../unresolved-sends.js'

const NOW = 1_800_000_000_000
const CHAIN = 11_155_111
const LINE: Line = { chainId: CHAIN, key: `${String(CHAIN)}:0xpayer` }
const PAYER: Payer = { origin: 'https://shop.eth', sender: 7 }
const MOVE: Move = { kind: 'transfer', asset: 'ETH', to: 'payee', amount: '5' }
const signal = new AbortController().signal
const SILENT = [{ ok: false, reason: 'unavailable' }, { ok: false, reason: 'failed' }] as const

const answer = <T>(value: T): Answer<T> => ({ ok: true, value })
const operation = (place: unknown): CryptoOperation => ({ name: 'signTransaction', args: [{ chainId: CHAIN, nonce: place as number }] })

interface World {
  readonly deps: MoveSignerDeps
  readonly order: MoveOrder
  readonly source: PayingSource
  /** What was asked, in order. */
  readonly asked: string[]
  readonly placed: CryptoOperation[]
  readonly builds: BuildContext[]
  readonly signs: CryptoOperation[]
  says: {
    money: boolean
    /** The place of an operation; `given` is the number it holds. */
    place: (given: number | undefined) => Answer<Place | null>
    build: (context: BuildContext) => Answer<Built>
    cost: Answer<Cost>
    fate: (txid: string) => Seen | undefined
    signed: () => Promise<SignedTransaction>
  }
}

function world (fate?: CryptoPort['fate']): World {
  const asked: string[] = []
  const placed: CryptoOperation[] = []
  const builds: BuildContext[] = []
  const signs: CryptoOperation[] = []
  const says: World['says'] = {
    money: true,
    place: (given) => answer({ key: `eip155:${String(CHAIN)}`, next: 5, ...(given === undefined ? {} : { given }) }),
    build: ({ place }) => answer({ ok: true, operation: operation(place), fee: 100n }),
    cost: answer({ ok: true, fee: 100n, reserve: 100n }),
    fate: () => undefined,
    signed: async () => ({ raw: Uint8Array.from([1]), txid: 'signed', spends: [] })
  }
  const money: Pick<CryptoMoney, 'by' | 'place' | 'build' | 'cost'> = {
    by: { id: 'c', name: 'Some Crypto' },
    place: async (of) => {
      const given = (of.args[0] as unknown as { readonly nonce?: number }).nonce
      asked.push(given === undefined ? 'place' : 'place again')
      placed.push(of)
      return says.place(given)
    },
    build: async (_move, _from, context) => { asked.push('build'); builds.push(context); return says.build(context) },
    cost: async () => { asked.push('cost'); return says.cost }
  }
  const source: PayingSource = { path: 'm/0', scheme: 'ecdsa', address: '0xPayer', receive: [], key: async () => null }
  return {
    deps: {
      money: () => says.money ? money as CryptoMoney : undefined,
      sign: async (_code, of) => { asked.push('sign'); signs.push(of); return await says.signed() },
      places: createPlaceLedger(() => NOW),
      unresolved: createUnresolvedSends(() => {}),
      fate: fate ?? (async (sent) => says.fate(sent.txid))
    },
    order: { code: 'ETH_0_1', move: MOVE, source, payer: PAYER },
    source, asked, placed, builds, signs, says
  }
}

const caught = async (work: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await work.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}
const inLine = async (w: World, over: Partial<MoveOrder> = {}, floor = 0, stop: AbortSignal = signal): Promise<SignedTransaction & { readonly place: number }> => await signInLine(w.deps, { ...w.order, ...over }, LINE, { floor }, stop)

describe('a payment from an address with a line', () => {
  it('is built for the place read, asked for its place again before the Account is asked, and only then takes it', async () => {
    const w = world()
    w.says.signed = async () => { expect(w.deps.places.floorOf(LINE.key), 'nothing is taken before the signature').toBe(0); return { raw: Uint8Array.from([1]), txid: 'signed' } }
    expect(await inLine(w)).toMatchObject({ txid: 'signed', place: 5 })
    expect(w.asked).toEqual(['place', 'build', 'place again', 'sign'])
    expect(w.builds[0]).toMatchObject({ place: 5, spent: [] })
    expect(w.signs).toEqual([operation(5)])
    expect(w.deps.places.floorOf(LINE.key)).toBe(6)
  })

  it('asks for the place on the chain of the move, not on the first network of its coin', async () => {
    const w = world()
    await inLine(w)
    expect(w.placed[0]).toEqual({ name: 'signTransaction', args: [{ chainId: CHAIN }] })
  })

  it('takes no place the chain or an earlier payment has: the higher of the two, past one another transaction may still be mined at', async () => {
    const w = world()
    expect((await inLine(w, {}, 9)).place).toBe(9)
    const other = world()
    other.deps.places.take(LINE.key, 5)
    expect((await inLine(other, {}, other.deps.places.floorOf(LINE.key))).place).toBe(6)
  })

  it.each([
    ['another number', (given: number | undefined) => answer({ key: `eip155:${String(CHAIN)}`, next: 5, given: (given ?? 0) + 1 })],
    ['no number', () => answer({ key: `eip155:${String(CHAIN)}`, next: 5 })],
    ['the same number on another chain', (given: number | undefined) => answer({ key: 'eip155:1', next: 5, given: given ?? 0 })],
    ['no line at all', () => answer(null)]
  ] as const)('signs nothing when the transaction built holds %s, and the place stays free', async (_what, again) => {
    const w = world()
    const first = w.says.place
    w.says.place = (given) => given === undefined ? first(given) : again(given)
    const error = await caught(inLine(w))
    expect(error).toMatchObject({ kind: 'refused', reason: 'the transaction does not take the place in line it was given' })
    expect(w.signs).toEqual([])
    expect(w.deps.places.floorOf(LINE.key)).toBe(0)
  })

  it.each([['another chain', answer({ key: 'eip155:1', next: 5 })], ['a coin with no line', answer(null)]] as const)('builds nothing when the wallet is on %s', async (_what, first) => {
    const w = world()
    w.says.place = () => first
    expect((await caught(inLine(w))).kind).toBe('refused')
    expect(w.asked).toEqual(['place'])
  })

  it('takes a silence, and an answer that is not one, for nobody having answered and never for a refusal, wherever it falls', async () => {
    for (const silence of SILENT) {
      for (const at of ['no Crypto', 'place', 'build', 'place again'] as const) {
        const w = world()
        const first = w.says.place
        if (at === 'no Crypto') w.says.money = false
        else if (at === 'build') w.says.build = () => silence
        else w.says.place = (given) => (given === undefined) === (at === 'place') ? silence : first(given)
        expect((await caught(inLine(w))).kind, at).toBe('unavailable')
        expect(w.signs, at).toEqual([])
        expect(w.deps.places.floorOf(LINE.key), at).toBe(0)
      }
      const w = world()
      w.says.cost = silence
      const money = w.deps.money('ETH_0_1', PAYER.origin, signal) as CryptoMoney
      expect((await caught(costOf(money, [MOVE], w.source))).kind).toBe('unavailable')
    }
  })

  it('gives each refusal of the Crypto the end its reason has, and keeps the Crypto\'s words under its name for any other', async () => {
    const ends = async (reason: 'fee-short' | 'input-short' | 'fee-unreadable' | 'fee-too-high' | 'other' | 'held', words?: string): Promise<LegError> => {
      const w = world()
      w.says.build = () => answer({ ok: false, reason, ...(words === undefined ? {} : { words }) })
      const error = await caught(inLine(w))
      expect(w.signs, reason).toEqual([])
      return error
    }
    expect(await ends('fee-short')).toEqual(new FeeNotCovered('fee'))
    expect(await ends('input-short')).toEqual(new FeeNotCovered('input'))
    expect(await ends('fee-unreadable')).toMatchObject({ problem: 'unreadable' })
    expect(await ends('fee-too-high')).toMatchObject({ problem: 'too-high' })
    expect(await ends('held')).toBeInstanceOf(UnresolvedSendError)
    expect(await ends('other', 'no such coin')).toMatchObject({ kind: 'refused', reason: 'Some Crypto: no such coin' })
    expect((await ends('other')).reason).toContain('Some Crypto refused')
  })

  it('signs nothing but a transaction, whatever the Crypto builds', async () => {
    const w = world()
    w.says.build = () => answer({ ok: true, operation: { name: 'signMessage', args: ['pay me'] } })
    expect((await caught(inLine(w))).kind).toBe('refused')
    expect(w.signs).toEqual([])
  })

  it('takes no place for a signature that came too late, was declined, or was never asked for: the next payment signs at the same one', async () => {
    const w = world()
    const late = new LegError('refused', 'the quote ended before the signature was made')
    expect(await caught(inLine(w, { inTime: () => { throw late } }))).toBe(late)
    expect(w.signs).toHaveLength(1)
    expect(w.deps.places.floorOf(LINE.key)).toBe(0)

    const said = w.says.signed
    w.says.signed = async () => { throw new LegError('declined', 'the person closed the sheet') }
    expect((await caught(inLine(w))).kind).toBe('declined')
    expect(w.deps.places.floorOf(LINE.key)).toBe(0)

    const stop = new AbortController()
    const build = w.says.build
    w.says.signed = said
    w.says.build = (context) => { stop.abort(); return build(context) }
    expect((await caught(inLine(w, {}, 0, stop.signal))).kind).toBe('unavailable')
    expect(w.signs).toHaveLength(2)
    w.says.build = build
    expect((await inLine(w)).place).toBe(5)
  })

  it('gives two payments begun at once two places, though the chain counts neither yet', async () => {
    const w = world()
    let open = 0
    w.says.signed = async () => {
      open += 1
      expect(open, 'one signature is asked at a time').toBe(1)
      await new Promise((resolve) => { setTimeout(resolve, 5) })
      open -= 1
      return { raw: Uint8Array.from([1]), txid: 'signed' }
    }
    const pay = async (): Promise<number> => await w.deps.places.exclusive(LINE.key, async (floor) => (await inLine(w, {}, floor)).place)
    expect(await Promise.all([pay(), pay()])).toEqual([5, 6])
    expect(w.signs).toEqual([operation(5), operation(6)])
  })

  it('gives the signatures of one turn a place each', async () => {
    const w = world()
    const turn = { floor: 0 }
    const places: number[] = []
    for (let at = 0; at < 3; at += 1) places.push((await signInLine(w.deps, w.order, LINE, turn, signal)).place)
    expect(places).toEqual([5, 6, 7])
  })

  it('is not signed above the most the network may ask for it, by the fee the Crypto states or, when it states none, by what it says the move costs', async () => {
    const w = world()
    expect((await inLine(w, { most: 100n })).place).toBe(5)
    const error = await caught(inLine(w, { most: 99n }))
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ problem: 'too-high', reason: FEE_RISEN_WORDS })
    expect(w.asked).not.toContain('cost')

    w.says.build = ({ place }) => answer({ ok: true, operation: operation(place) })
    expect(await caught(inLine(w, { most: 99n }))).toBeInstanceOf(FeeOutOfBounds)
    expect(w.signs).toHaveLength(1)
    expect((await inLine(w, { most: 100n })).txid).toBe('signed')
  })
})

const KEY = Uint8Array.from({ length: 32 }, () => 7)
const script = p2wpkh(secp256k1.getPublicKey(KEY, true)).script

/** A signed Bitcoin payment that spends the coins named, as a leg that was sent. */
function sent (coins: readonly number[], amount: bigint, from = '0xPayer'): LegState & { readonly spends: readonly string[] } {
  const tx = new Transaction()
  for (const coin of coins) tx.addInput({ txid: coin.toString(16).padStart(64, '0'), index: 0, witnessUtxo: { script, amount: 100_000n } })
  tx.addOutput({ script, amount })
  tx.sign(KEY)
  tx.finalize()
  return {
    executor: 'facilitator-channel', phase: 'signed', network: 'bitcoin', payer: PAYER.origin, from, signedHex: hex.encode(tx.extract()), txid: tx.id, code: 'BTC_0_1',
    expected: { kind: 'bitcoin', to: 'payee', amount: '5' }, signedAt: NOW, broadcastAt: NOW, spends: coins.map((coin) => `${coin.toString(16).padStart(64, '0')}:0`)
  }
}

/** A world where `legs` were sent and no node showed them, and the Crypto cannot build a payment while one of `stopping` is among the coins it must spend. */
function holding (legs: ReadonlyArray<ReturnType<typeof sent>>, stopping: ReadonlyArray<ReturnType<typeof sent>> = legs, fate?: CryptoPort['fate']): World {
  const w = world(fate)
  for (const leg of legs) w.deps.unresolved.track(leg, true)
  const blocked = new Set(stopping.flatMap((leg) => leg.spends))
  w.says.build = ({ spent }) => spent.some((coin) => blocked.has(coin)) ? answer({ ok: false, reason: 'held' }) : answer({ ok: true, operation: operation(null) })
  return w
}
const overCoins = async (w: World, over: Partial<MoveOrder> = {}): Promise<SignedTransaction> => await signOverCoins(w.deps, { ...w.order, code: 'BTC_0_1', ...over }, signal)
const heldIds = (w: World): readonly string[] => w.deps.unresolved.sends().map((send) => send.txid)
const seen = (state: Seen['state']): Seen => ({ state, proven: false })

describe('a payment of coins beside a send that may still be mined', () => {
  const A = sent([1], 60_000n)
  const B = sent([2, 3], 70_000n)

  it('is handed no coin when nothing is held, and every coin of the sends from its own address when some are', async () => {
    const w = world()
    w.deps.unresolved.track(sent([9], 1_000n, 'another address'), true)
    await overCoins(w)
    expect(w.builds[0]).toMatchObject({ place: null, spent: [] })
    w.deps.unresolved.track(A, true)
    w.deps.unresolved.track(B, true)
    w.says.signed = async () => ({ raw: Uint8Array.from([1]), txid: 'new', spends: [...A.spends, ...B.spends] })
    await overCoins(w)
    expect(w.builds[1]?.spent).toEqual([...A.spends, ...B.spends])
  })

  it.each(['known', 'mined', 'failed'] as const)('ends when a node shows the send as %s: it has arrived, and nothing is signed from other coins', async (state) => {
    const w = holding([A])
    w.says.fate = () => seen(state)
    const error = await caught(overCoins(w))
    expect(error).toBeInstanceOf(UnresolvedSendError)
    expect(error).toMatchObject({ arrived: true, reason: ARRIVED_REFUSAL })
    expect(w.signs).toEqual([])
    expect(w.builds).toHaveLength(1)
    expect(heldIds(w)).toEqual([A.txid])
  })

  it.each([['nobody could say', undefined], ['no node shows it', seen('none')]] as const)('ends with the words that offer Dismiss when %s: neither proves the send dead', async (_what, fate) => {
    const w = holding([A])
    w.says.fate = () => fate
    const error = await caught(overCoins(w))
    expect(error).toMatchObject({ arrived: false, reason: UNRESOLVED_REFUSAL })
    expect(error.reason).toMatch(/Dismiss/)
    expect(error.reason).not.toBe(ARRIVED_REFUSAL)
    expect(w.signs).toEqual([])
    expect(w.builds).toHaveLength(1)
    expect(heldIds(w)).toEqual([A.txid])
  })

  it('is asked for once more, without the coins of a send that is proved dead, and is signed', async () => {
    const w = holding([A])
    w.says.fate = () => seen('replaced')
    expect(await overCoins(w)).toMatchObject({ txid: 'signed' })
    expect(w.builds.map((each) => each.spent)).toEqual([A.spends, []])
    expect(heldIds(w)).toEqual([])
  })

  it('is still built against the send that is not proved dead when another one is, and is not asked for a third time', async () => {
    const w = holding([A, B], [A])
    w.says.fate = (txid) => txid === A.txid ? seen('replaced') : undefined
    w.says.signed = async () => ({ raw: Uint8Array.from([1]), txid: 'new', spends: [B.spends[1] as string] })
    expect(await overCoins(w)).toMatchObject({ txid: 'new' })
    expect(w.builds.map((each) => each.spent)).toEqual([[...A.spends, ...B.spends], B.spends])
    expect(heldIds(w)).toEqual([B.txid])

    const stuck = holding([A, B])
    stuck.says.fate = (txid) => txid === A.txid ? seen('replaced') : undefined
    expect(await caught(overCoins(stuck))).toMatchObject({ arrived: false, reason: UNRESOLVED_REFUSAL })
    expect(stuck.builds).toHaveLength(2)
    expect(stuck.signs).toEqual([])
  })

  it('ends for a send that arrived though another one is proved dead', async () => {
    const w = holding([A, B])
    w.says.fate = (txid) => txid === A.txid ? seen('replaced') : seen('mined')
    expect(await caught(overCoins(w))).toMatchObject({ arrived: true })
    expect(w.signs).toEqual([])
    expect(heldIds(w)).toEqual([B.txid])
  })

  it('looks at no send when the Crypto refuses for anything else, or does not answer', async () => {
    const looked: string[] = []
    for (const [said, kind] of [[answer({ ok: false, reason: 'fee-short' } as const), 'refused'], [SILENT[0], 'unavailable'], [SILENT[1], 'unavailable']] as const) {
      const w = holding([A])
      w.says.build = () => said
      w.says.fate = (txid) => { looked.push(txid); return seen('replaced') }
      expect((await caught(overCoins(w))).kind).toBe(kind)
      expect(w.signs).toEqual([])
      expect(heldIds(w)).toEqual([A.txid])
    }
    expect(looked).toEqual([])
  })

  it.each([
    ['spends none of its coins', ['ff'.repeat(32) + ':0', ...B.spends]],
    ['spends coins of one of the two only', B.spends],
    ['does not say what it spends', undefined]
  ] as const)('is never handed on to be sent when what was signed %s', async (_what, spends) => {
    const w = holding([A, B], [])
    w.says.signed = async () => ({ raw: Uint8Array.from([1]), txid: 'new', ...(spends === undefined ? {} : { spends }) })
    expect(await caught(overCoins(w))).toMatchObject({ arrived: false, reason: NOT_REPLACING_REFUSAL })
    expect(heldIds(w)).toEqual([A.txid, B.txid])
  })

  it('is not built beside a send whose coins nobody named, unless that send is proved dead: it is let go, or it has arrived, or the person is told to Dismiss it', async () => {
    const { spends: _spends, ...unnamed } = A
    const beside = (fate: Seen | undefined): World => {
      const w = world()
      w.says.fate = (txid) => txid === A.txid ? fate : undefined
      w.deps.unresolved.track(unnamed, true)
      return w
    }
    for (const fate of [undefined, seen('none')]) {
      const w = beside(fate)
      expect(await caught(overCoins(w))).toMatchObject({ arrived: false, reason: UNRESOLVED_REFUSAL })
      expect([w.builds, w.signs, heldIds(w)]).toEqual([[], [], [A.txid]])
    }
    const arrived = beside(seen('mined'))
    expect(await caught(overCoins(arrived))).toMatchObject({ arrived: true, reason: ARRIVED_REFUSAL })
    expect(arrived.signs).toEqual([])
    const dead = beside(seen('replaced'))
    expect(await overCoins(dead)).toMatchObject({ txid: 'signed' })
    expect(heldIds(dead)).toEqual([])
    // One proved dead leaves the other unnamed one in the way.
    const two = beside(seen('replaced'))
    two.deps.unresolved.track({ ...unnamed, txid: B.txid }, true)
    expect(await caught(overCoins(two))).toMatchObject({ arrived: false, reason: UNRESOLVED_REFUSAL })
    expect(heldIds(two)).toEqual([B.txid])
  })

  it('is not signed above the most the network may ask for it, by the fee the Crypto states or, when it states none, by what it says the move costs', async () => {
    const w = world()
    expect((await overCoins(w, { most: 100n })).txid).toBe('signed')
    const error = await caught(overCoins(w, { most: 99n }))
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ problem: 'too-high', reason: FEE_RISEN_WORDS })
    expect(w.asked).not.toContain('cost')
    w.says.build = ({ place }) => answer({ ok: true, operation: operation(place) })
    expect(await caught(overCoins(w, { most: 99n }))).toBeInstanceOf(FeeOutOfBounds)
    expect(w.signs).toHaveLength(1)
    expect((await overCoins(w, { most: 100n })).txid).toBe('signed')
  })

  it('is not handed on when its signature came too late', async () => {
    const late = new LegError('refused', 'too late')
    expect(await caught(overCoins(world(), { inTime: () => { throw late } }))).toBe(late)
  })
})

describe('a held send whose fate the Crypto tells', () => {
  const A = sent([1], 60_000n)
  /** What the port of the browser makes of the look of a Crypto, which says nothing of what took the coins when it is asked only whether a node shows the send. */
  const told = (looked: Answer<Looked>): World => {
    const graces = createGraces(() => NOW, () => NOW)
    const port = createCryptoPort({ send: async () => 'unsent', money: () => ({ by: { id: 'c', name: 'Some Crypto' }, look: async (_id, _raw, _move, shownOnly) => shownOnly === true ? answer({ state: 'none', proven: false }) : looked, place: async () => answer(null) }), graces })
    return holding([A], [A], port.fate)
  }

  it('is read at once, inside the grace of its send, and a proved spender of its coins lets the payment go on', async () => {
    const w = told(answer({ state: 'replaced', proven: false, by: 'ee'.repeat(32) }))
    expect(await overCoins(w)).toMatchObject({ txid: 'signed' })
  })

  it('has arrived when a node says it spent its own coin, though no node lists it: nothing is signed from other coins', async () => {
    const w = told(answer({ state: 'none', proven: false, by: A.txid }))
    expect(await caught(overCoins(w))).toMatchObject({ arrived: true, reason: ARRIVED_REFUSAL })
    expect(w.signs).toEqual([])
    expect(w.builds).toHaveLength(1)
    expect(heldIds(w)).toEqual([A.txid])
  })

  it('has said nothing of itself when it does not answer, or names no spender', async () => {
    for (const looked of [...SILENT, answer({ state: 'replaced', proven: false } as const), answer({ state: 'none', proven: false } as const)]) {
      const w = told(looked)
      expect(await caught(overCoins(w))).toMatchObject({ arrived: false, reason: UNRESOLVED_REFUSAL })
      expect(w.signs).toEqual([])
    }
  })
})

describe('two payments of one coin begun close together', () => {
  const spending = (txid: string) => async (): Promise<SignedTransaction> => ({ raw: Uint8Array.from([1]), txid, spends: ['coin:0'] })
  const over = async (w: World): Promise<SignedTransaction> => await signOverCoins(w.deps, { ...w.order, code: 'BTC_0_1' }, signal)

  it('sends only one of two signed over the same coin while neither was noted', async () => {
    const w = world()
    let release = (): void => {}
    w.says.signed = async () => { await new Promise<void>((resolve) => { release = resolve }); return await spending('first')() }
    const first = over(w)
    await new Promise((resolve) => setTimeout(resolve, 0))
    w.says.signed = spending('second')
    expect((await over(w)).txid).toBe('second')
    release()
    await expect(first).rejects.toThrow(TAKEN_REFUSAL)
  })

  it('refuses one built after a signature that nothing has sent yet, and lets it through once that send is noted and held', async () => {
    const w = world()
    w.says.signed = spending('first')
    await over(w)
    w.says.signed = spending('second')
    await expect(over(w)).rejects.toThrow(TAKEN_REFUSAL)
    w.deps.unresolved.track({ network: 'bitcoin', phase: 'broadcast', txid: 'first', from: '0xPayer', spends: ['coin:0'] } as unknown as LegState, true)
    expect((await over(w)).txid).toBe('second')
  })
})
