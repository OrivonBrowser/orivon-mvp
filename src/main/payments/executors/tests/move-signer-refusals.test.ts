// What the one signer refuses of a Crypto before the Account is asked for anything, and of a signature afterwards: a transaction at another place than the one read in the turn, something that is not
// a transaction, and signed bytes nobody named, which nobody could follow.
import { describe, expect, it } from 'vitest'
import type { CryptoMoney } from '../../../wallet/crypto-money.js'
import { LegError } from '../executor.js'
import { signInLine, signOverCoins } from '../move-signer.js'
import type { MoveOrder, MoveSignerDeps } from '../move-signer.js'
import { createPlaceLedger } from '../place-ledger.js'
import { signOver } from '../router-ports.js'
import { createUnresolvedSends } from '../unresolved-sends.js'
import { PAYEE, PAYER } from './rig.js'

const signal = new AbortController().signal
const KEY = '1:0xpayer'
const LINE = { chainId: 1, key: KEY }
const TRANSACTION = { name: 'signTransaction', args: [{ to: PAYEE, nonce: 5 }] }

type Placed = { readonly key: string, readonly next: number, readonly given?: number } | null

/** A Crypto whose chain counts five transactions of the address, and that builds `operation` and says it stands at `built`. */
function rig (operation: { readonly name: string, readonly args: readonly unknown[] }, built: Placed = { key: 'eip155:1', next: 5, given: 5 }) {
  let signs = 0
  const money = {
    code: 'ETH_0_1',
    by: { id: 'some-crypto', name: 'Some Crypto' },
    place: async (asked: unknown) => ({ ok: true, value: asked === operation ? built : { key: 'eip155:1', next: 5 } }),
    build: async () => ({ ok: true, value: { ok: true, operation, fee: 1n } })
  } as unknown as CryptoMoney
  const deps: MoveSignerDeps = {
    money: () => money,
    sign: async () => { signs += 1; return { raw: Uint8Array.of(1), txid: '0xid' } },
    places: createPlaceLedger(() => 0),
    unresolved: createUnresolvedSends(),
    fate: async () => undefined
  }
  const source = { path: 'm', scheme: 'ecdsa', address: '0xpayer', receive: [], key: async () => null } as unknown as MoveOrder['source']
  const order: MoveOrder = { code: 'ETH_0_1', move: { kind: 'transfer', asset: 'ETH', to: PAYEE, amount: '1' }, source, payer: PAYER }
  return { deps, order, signs: () => signs }
}

const refusalOf = async (run: Promise<unknown>): Promise<string> => {
  const error: unknown = await run.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  expect((error as LegError).kind).toBe('refused')
  return (error as LegError).reason
}

describe('a transaction a Crypto built for a payment', () => {
  it('is signed at the place read in the turn, which is then taken', async () => {
    const r = rig(TRANSACTION)
    expect(await signInLine(r.deps, r.order, LINE, { floor: 0 }, signal)).toMatchObject({ place: 5, txid: '0xid' })
    expect(r.deps.places.floorOf(KEY)).toBe(6)
  })

  it.each<[string, Placed]>([
    ['at a later place', { key: 'eip155:1', next: 5, given: 6 }],
    ['at the place of an earlier transaction', { key: 'eip155:1', next: 5, given: 4 }],
    ['at a place it does not name', { key: 'eip155:1', next: 5 }],
    ['in the line of another network', { key: 'eip155:10', next: 5, given: 5 }],
    ['in no line', null]
  ])('is never shown to the Account when it stands %s, and takes no place', async (_name, built) => {
    const r = rig(TRANSACTION, built)
    expect(await refusalOf(signInLine(r.deps, r.order, LINE, { floor: 0 }, signal))).toBe('the transaction does not take the place in line it was given')
    expect(r.signs()).toBe(0)
    expect(r.deps.places.floorOf(KEY)).toBe(0)
  })

  it('is never shown to the Account when it is not a transaction, whatever kind of coin it is of', async () => {
    const r = rig({ name: 'signMessage', args: ['hello'] })
    expect(await refusalOf(signInLine(r.deps, r.order, LINE, { floor: 0 }, signal))).toBe('Some Crypto built something other than a transaction to sign')
    expect(await refusalOf(signOverCoins(r.deps, r.order, signal))).toBe('Some Crypto built something other than a transaction to sign')
    expect(r.signs()).toBe(0)
  })
})

describe('a line a Crypto could not count', () => {
  it('signs nothing: a payment takes its place by the count alone', async () => {
    const r = rig(TRANSACTION)
    const money = r.deps.money('ETH_0_1', PAYER.origin, signal)
    const uncounted: MoveSignerDeps = { ...r.deps, money: () => ({ ...money as CryptoMoney, place: async () => ({ ok: true, value: { key: 'eip155:1' } }) }) }
    const error: unknown = await signInLine(uncounted, r.order, LINE, { floor: 0 }, signal).then(() => undefined, (caught: unknown) => caught)
    expect((error as LegError).kind).toBe('unavailable')
    expect(r.signs()).toBe(0)
  })
})

describe('the signature of a payment', () => {
  const operation = { name: 'signTransaction', args: [] } as never

  it('is taken with the name its Crypto gave the bytes', async () => {
    const sign = signOver((async (...asked: unknown[]) => { (asked[4] as { signed: (as: unknown) => void }).signed({ id: '0xid', spends: ['a:0'] }); return Uint8Array.of(7) }) as never)
    expect(await sign('ETH_0_1', operation, PAYER, signal)).toEqual({ raw: Uint8Array.of(7), txid: '0xid', spends: ['a:0'] })
  })

  it('is refused when its Crypto gave the bytes no name, or when there are none', async () => {
    const unnamed = signOver((async () => Uint8Array.of(7)) as never)
    expect(await refusalOf(unnamed('ETH_0_1', operation, PAYER, signal))).toBe('the wallet could not finish the transaction')
    const empty = signOver((async (...asked: unknown[]) => { (asked[4] as { signed: (as: unknown) => void }).signed({ id: '0xid' }); return new Uint8Array() }) as never)
    expect(await refusalOf(empty('ETH_0_1', operation, PAYER, signal))).toBe('the wallet could not finish the transaction')
  })
})
