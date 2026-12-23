// The two spellings of a stored leg, for a service nobody knows any more: both are read, both hold their place in line, and each is written back as it was.
import { beforeAll, describe, expect, it } from 'vitest'
import { ethereumAsset } from '../../../payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import type { LegState } from '../executors/executor.js'
import { createPlaceLedger } from '../executors/place-ledger.js'
import { ask, ETH_ADDRESS, PAYEE, receiptOf, rig, waitsForAddress } from '../executors/tests/rig.js'
import { transferExecutor } from '../executors/tests/transfer-rig.js'
import { readHeld } from '../in-progress-model.js'
import { writeNames } from '../leg-names.js'

type Json = Record<string, unknown>
const GONE = 'https://gone.example#pay'
const ETH = ethereumAsset('mainnet', 'ETH')
const KNOWN = new Set(['facilitator-channel'])
const LINE = `1:${ETH_ADDRESS.toLowerCase()}`

/** What an earlier version kept of a transaction it signed at nonce 5 and sent. */
let sent: Json
beforeAll(async () => {
  const r = rig()
  const { code: _code, move: _move, ...held } = await transferExecutor(r, DIRECT_TRANSFER_ID).start(await r.confirm(ask(ETH, 1_000n), PAYEE), r.signal)
  sent = { ...held, phase: 'broadcast', broadcastAt: held.signedAt } as unknown as Json
})
const respelled = (move: boolean): Json => {
  const { network: _network, chainId, nonce, expected, ...rest } = sent
  return { ...rest, code: 'ETH_0_1', place: { key: `eip155:${String(chainId)}`, at: nonce }, ...(move ? { move: { kind: 'transfer', asset: 'ETH', to: PAYEE, amount: '1000' } } : { expected }) }
}
const SPELLINGS: ReadonlyArray<readonly [string, () => Json]> = [
  ['by network, chain id and nonce', () => sent],
  ['by code and place', () => respelled(false)],
  ['by code, place and move', () => respelled(true)]
]

describe('a stored leg of a service that is gone', () => {
  it.each(SPELLINGS)('named %s holds its address, and the payment after it takes the next place', async (_name, stored) => {
    const held = readHeld(stored(), KNOWN) as LegState
    expect(held).toMatchObject({ network: 'ethereum', chainId: 1, nonce: 5 })
    const r = rig()
    const nonces = createPlaceLedger(() => r.clock.now)
    const executor = transferExecutor(r, GONE, [], { nonces })
    executor.adopt(held)
    const next = await r.confirm(ask(ETH, 2_000n), PAYEE)
    const begin = async (signal: AbortSignal): Promise<LegState> => await transferExecutor(r, DIRECT_TRANSFER_ID, [], { nonces }).start(next, signal)
    expect(await waitsForAddress(begin, () => r.eth.world.signs)).toBe(true)
    // A block has the first; the node's count has not moved yet.
    nonces.unhold(LINE, 5, held.txid)
    r.eth.world.receipts.set(held.txid, { receipt: receiptOf(held.txid, 1), verified: true })
    expect(r.eth.world.count).toBe(5)
    expect(await begin(r.signal)).toMatchObject({ nonce: 6 })
  })

  it.each(SPELLINGS)('named %s is written back as it was read', (_name, stored) => {
    expect(JSON.parse(JSON.stringify(writeNames(readHeld(stored(), KNOWN) as LegState)))).toEqual(JSON.parse(JSON.stringify(stored())))
  })

  it('is not read when it says its names both ways, or not whole', () => {
    const named = respelled(true)
    const place = named['place'] as Json
    const move = named['move'] as Json
    for (const bad of [
      { ...named, network: 'ethereum' }, { ...named, chainId: 1 }, { ...named, nonce: 5 }, { ...named, expected: sent['expected'] },
      { ...named, code: undefined }, { ...named, code: 'SOL_0_1' }, { ...named, code: 'BTC_0_1' },
      { ...named, place: undefined }, { ...named, place: { ...place, key: 'eip155:0' } }, { ...named, place: { ...place, key: 'eip155:11155111' } }, { ...named, place: { ...place, at: -1 } }, { ...named, place: { ...place, was: 4 } },
      { ...named, move: undefined }, { ...named, move: { ...move, asset: 'NOPE' } }, { ...named, move: { ...move, kind: 'call' } }, { ...named, move: { ...move, memo: 'x' } }
    ]) expect(readHeld(bad, KNOWN)).toBeUndefined()
  })
})
