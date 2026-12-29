import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ethereumAsset } from '../../../../payments/assets.js'
import { MAX_ETH_FEE_PER_GAS } from '../../../../packages/wallet/eth/money/fees.js'
import { encodeTransfer } from '../../../../../test/support/recorded-coin-bytes.js'
import { readSignedTransaction } from '../../../../../test/support/signed-transactions.js'
import { confirmedLeg, LegError, REFUSAL_GRACE_MS } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, LegState } from '../executor.js'
import { PortError } from '../ports.js'
import type { EthWorld, Rig } from './rig.js'
import { ask, ETH_ADDRESS, FEES, NOW, PAYEE, PAYER, receiptOf, rig, USDC, waitsForAddress } from './rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC_ASSET = ethereumAsset('mainnet', 'USDC')
const ONE_TENTH = 10n ** 17n

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

describe('an Ether transfer', () => {
  it('signs once, holds the bytes and the id, and sends nothing until it is advanced', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    const state = await r.executor().start(leg, r.signal)
    expect(state).toMatchObject({ phase: 'signed', network: 'ethereum', chainId: 1, from: ETH_ADDRESS, nonce: 5, expected: { kind: 'ether', to: PAYEE, amount: ONE_TENTH.toString() } })
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent).toHaveLength(0)
    const read = readSignedTransaction(Uint8Array.from(Buffer.from(state.signedHex, 'hex')))
    expect(read).toMatchObject({ txid: state.txid, to: PAYEE, value: ONE_TENTH, nonce: 5, chainId: 1 })
  })

  it('asks for the signature on the paying tab and nothing else', async () => {
    const r = rig()
    const asked: unknown[] = []
    const base = r.eth.sign.ethereum
    r.eth.sign.ethereum = async (transaction, payer, signal) => { asked.push({ transaction, payer }); return await base(transaction, payer, signal) }
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    await r.executor().start(leg, r.signal)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ payer: PAYER, transaction: { to: PAYEE, from: ETH_ADDRESS, value: `0x${ONE_TENTH.toString(16)}`, gas: 26_250 } })
  })

  it('advance after a crash between sign and broadcast signs nothing and broadcasts identical bytes', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    const before = await r.executor().start(leg, r.signal)
    const stored = JSON.parse(JSON.stringify(before)) as typeof before
    const restarted = r.executor()
    restarted.adopt(stored)
    const after = await restarted.advance(stored, r.signal)
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent).toHaveLength(1)
    expect(bytesToHex(r.eth.world.sent[0] as Uint8Array)).toBe(stored.signedHex)
    expect(after.txid).toBe(stored.txid)
    expect(after.signedHex).toBe(stored.signedHex)
    expect(after.phase).toBe('broadcast')
    await restarted.advance(after, r.signal)
    expect(r.eth.world.signs).toBe(1)
  })

  it('sends the same bytes again while the network has not mined them, and never signs again', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.eth.world.sendError = new PortError('unavailable')
    state = await executor.advance(state, r.signal)
    expect(state.phase).toBe('signed')
    r.eth.world.sendError = null
    state = await executor.advance(state, r.signal)
    state = await executor.advance(state, r.signal)
    expect(state.phase).toBe('broadcast')
    expect(r.eth.world.signs).toBe(1)
    expect(new Set(r.eth.world.sent.map((raw) => bytesToHex(raw))).size).toBe(1)
  })

  it('sends the same bytes again when the node dropped them, and leaves a transaction it still holds alone', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    expect(r.eth.world.sent).toHaveLength(1)
    state = await executor.advance(state, r.signal)
    expect(r.eth.world.sent).toHaveLength(2)
    expect(r.eth.world.sent[1]).toEqual(r.eth.world.sent[0])
    r.eth.world.known.add(state.txid)
    await executor.advance(state, r.signal)
    expect(r.eth.world.sent).toHaveLength(2)
    expect(r.eth.world.signs).toBe(1)
  })

  it('resolves done only on a receipt of status 1 read through the verified path', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: false })
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: true })
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', delivered: ONE_TENTH.toString() })
  })

  it('is done on a receipt too old for any node to check once 64 blocks lie on it and the checked count of its address has passed its nonce, says that nobody checked it, and frees the address', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.advance(await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal), r.signal)
    const receipt = receiptOf(state.txid, 1)
    r.eth.world.receipts.set(state.txid, { receipt, verified: false })
    const at = async (count: number, on: number): Promise<LegState> => {
      r.eth.world.count = count
      Object.assign(r.eth.port, { head: receipt.blockNumber + on })
      return state = await executor.advance(state, r.signal)
    }
    expect((await at(6, 63)).phase).toBe('broadcast')
    expect((await at(5, 64)).phase).toBe('broadcast')
    expect(await waitsForAddress(async (signal) => await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
    expect(await at(6, 64)).toMatchObject({ phase: 'done', unchecked: true, delivered: ONE_TENTH.toString() })
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(6)
    // The word of a node nobody checked never says that a payment failed: the person would pay again.
    const other = rig()
    const failing = other.executor()
    const sent = await failing.advance(await failing.start(await other.confirm(ask(ETH, ONE_TENTH), PAYEE), other.signal), other.signal)
    other.eth.world.receipts.set(sent.txid, { receipt: receiptOf(sent.txid, 0), verified: false })
    other.eth.world.count = 6
    Object.assign(other.eth.port, { head: receipt.blockNumber + 1_000 })
    expect((await failing.advance(sent, other.signal)).phase).toBe('broadcast')
  })

  it('a status-0 receipt never resolves done', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 0), verified: true })
    const after = await executor.advance(state, r.signal)
    expect(after.phase).toBe('failed')
    expect(after.failure).toContain('did not go through')
    expect((await executor.advance(after, r.signal)).phase).toBe('failed')
  })

  it('reads no receipt of another transaction as its own, and no receipt without a status', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(`0x${'ab'.repeat(32)}`, 1), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, null), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('fails a leg the network refused only when it does not hold those bytes either, once the grace has passed', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.eth.world.sendError = new PortError('rejected')
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.clock.now += 1
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    r.eth.world.known.add(state.txid)
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('keeps a refused leg signed when the read of what the network holds fails', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.eth.world.sendError = new PortError('rejected')
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
  })

  it('gives the nonce back when the network finally refuses the bytes, so the next payment signs it again', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    expect(state.nonce).toBe(5)
    r.eth.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    r.eth.world.sendError = null
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(5)
  })

  it('fails a broadcast leg whose nonce another transaction took, once the grace has passed', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    expect(state.phase).toBe('broadcast')
    r.eth.world.sendError = new PortError('rejected')
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.clock.now += 1
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    r.eth.world.known.add(state.txid)
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('gives up a leg that was signed and never sent when the network does not know its bytes, sends nothing, and gives the nonce back', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', txid: state.txid })
    expect(gone?.failure).toMatch(/before it was sent/)
    expect(r.eth.world.sent).toHaveLength(0)
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(5)
  })

  it('leaves a signed leg alone that the network already holds, one that was sent, and one whose state it cannot read', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    r.eth.world.known.add(state.txid)
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    r.eth.world.known.delete(state.txid)
    const sent = await executor.advance(state, r.signal)
    expect(sent.phase).toBe('broadcast')
    expect(await executor.abandon?.(sent, r.signal)).toEqual(sent)
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
  })

  it('waits inside the grace for a leg the network does not know yet: a send that timed out may still show, and its nonce stays taken', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('gives nonces out one at a time to payments started together, each after the one before is in a block, and reads the chain\'s count at the next launch', async () => {
    const r = rig()
    const executor = r.executor()
    const legs = await Promise.all([r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.confirm(ask(ETH, ONE_TENTH), PAYEE)])
    const begun = legs.map(async (leg) => await executor.start(leg, r.signal))
    const states: LegState[] = []
    const ended: LegState[] = []
    for (const pending of begun) {
      const state = await pending
      expect(r.eth.world.signs).toBe(states.length + 1)
      states.push(state)
      r.eth.world.count = (state.nonce ?? 0) + 1
      r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: true })
      ended.push(await executor.advance(state, r.signal))
    }
    expect(ended.map((state) => state.phase)).toEqual(['done', 'done', 'done'])
    expect(states.map((state) => state.nonce)).toEqual([5, 6, 7])
    expect(new Set(states.map((state) => state.txid)).size).toBe(3)
    const restarted = r.executor()
    for (const state of ended) restarted.adopt(state)
    const next = await restarted.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    expect(next.nonce).toBe(8)
  })

  it('signs the nonce after a payment of the launch before even when the network still shows the count before it once that payment is in a block', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    const restarted = r.executor()
    restarted.adopt(signed)
    r.eth.world.receipts.set(signed.txid, { receipt: receiptOf(signed.txid, 1), verified: true })
    expect((await restarted.advance(signed, r.signal)).phase).toBe('done')
    expect(r.eth.world.count).toBe(signed.nonce)
    expect((await restarted.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe((signed.nonce ?? 0) + 1)
  })

  it('keeps a payment that is signed or sent from a launch before waiting at the next launch, and the one after it signs the next nonce', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    const restarted = r.executor()
    restarted.adopt(signed)
    expect(await waitsForAddress(async (signal) => await restarted.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
    r.eth.world.count = 6
    r.eth.world.receipts.set(signed.txid, { receipt: receiptOf(signed.txid, 1), verified: true })
    expect((await restarted.advance(signed, r.signal)).phase).toBe('done')
    expect((await restarted.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(6)
  })

  it('does not take a nonce for a signature the person declined', async () => {
    const r = rig()
    const executor = r.executor()
    r.eth.world.declines = true
    expect((await refusal(executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal))).kind).toBe('declined')
    r.eth.world.declines = false
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(5)
  })
})

describe('a token transfer', () => {
  it('signs a call of the pinned contract whose decoded recipient and amount are the leg\'s', async () => {
    const r = rig()
    const state = await r.executor().start(await r.confirm(ask(USDC_ASSET, 25_000_000n), PAYEE), r.signal)
    const read = readSignedTransaction(Uint8Array.from(Buffer.from(state.signedHex, 'hex')))
    expect(read?.to).toBe(USDC.toLowerCase())
    expect(read?.value).toBe(0n)
    expect(bytesToHex(read?.data ?? new Uint8Array())).toBe(bytesToHex(encodeTransfer(PAYEE, 25_000_000n)))
    expect(state.expected).toEqual({ kind: 'token', to: PAYEE, amount: '25000000', token: USDC })
  })

  it('needs the Transfer log of that token to that payee for that amount, beside a status of 1', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(USDC_ASSET, 25_000_000n), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    const settle = async (moved?: { token: string, to: string, amount: bigint }) => {
      r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1, moved), verified: true })
      return await executor.advance(state, r.signal)
    }
    expect((await settle()).phase).toBe('failed')
    expect((await settle({ token: USDC, to: PAYEE, amount: 24_999_999n })).phase).toBe('failed')
    expect((await settle({ token: USDC, to: '0x3333333333333333333333333333333333333333', amount: 25_000_000n })).phase).toBe('failed')
    expect((await settle({ token: '0xdAC17F958D2ee523a2206206994597C13D831ec7', to: PAYEE, amount: 25_000_000n })).phase).toBe('failed')
    expect(await settle({ token: USDC, to: PAYEE, amount: 25_000_000n })).toMatchObject({ phase: 'done', delivered: '25000000' })
  })

  it('refuses a token transfer when the address holds the tokens but not the fee', async () => {
    const r = rig()
    r.eth.world.coin = 1000n
    await refusal(r.executor().start(await r.confirm(ask(USDC_ASSET, 25_000_000n), PAYEE), r.signal))
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('what is checked before anything is signed', () => {
  const unsigned = async (adjust: (r: ReturnType<typeof rig>) => void): Promise<LegError> => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    adjust(r)
    const error = await refusal(r.executor().start(leg, r.signal))
    expect(r.eth.world.signs).toBe(0)
    expect(error.kind).toBe('refused')
    return error
  }

  it('refuses a leg that was not handed over as confirmed', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    const { leg: quoted, prepared, destination, payer } = leg
    const forged = JSON.parse(JSON.stringify({ leg: quoted, prepared, destination, payer }, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value)) as ConfirmedLeg
    await refusal(r.executor().start(forged, r.signal))
    await refusal(r.executor().start({ ...forged, leg: quoted, prepared, destination, payer } as ConfirmedLeg, r.signal))
    expect(r.eth.world.signs).toBe(0)
    expect((await r.executor().start(confirmedLeg({ leg: quoted, prepared, destination, payer }), r.signal)).phase).toBe('signed')
  })

  it('refuses the zero address and a token contract as the payee, which the facilitator already refuses to prepare', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    for (const destination of ['0x0000000000000000000000000000000000000000', USDC, USDC.toLowerCase()]) {
      await refusal(r.executor().start(confirmedLeg({ leg: leg.leg, prepared: { ...leg.prepared, target: destination }, destination, payer: PAYER }), r.signal))
    }
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses a payee that is not an address, and a prepared leg for another payee', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    await refusal(r.executor().start(confirmedLeg({ leg: leg.leg, prepared: { ...leg.prepared, target: 'vitalik.eth' }, destination: 'vitalik.eth', payer: PAYER }), r.signal))
    await refusal(r.executor().start(confirmedLeg({ leg: leg.leg, prepared: { ...leg.prepared, target: '0x3333333333333333333333333333333333333333' }, destination: PAYEE, payer: PAYER }), r.signal))
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses a prepared leg whose amounts moved from the leg the person confirmed', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    await refusal(r.executor().start(confirmedLeg({ leg: leg.leg, prepared: { ...leg.prepared, output: ONE_TENTH + 1n }, destination: PAYEE, payer: PAYER }), r.signal))
    await refusal(r.executor().start(confirmedLeg({ leg: { ...leg.leg, output: ONE_TENTH - 1n }, prepared: leg.prepared, destination: PAYEE, payer: PAYER }), r.signal))
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses a leg of another facilitator, a swap, and a token the table does not list', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    const executor = r.executor()
    await refusal(executor.start(confirmedLeg({ ...leg, leg: { ...leg.leg, facilitator: 'someone-else' } }), r.signal))
    await refusal(executor.start(confirmedLeg({ ...leg, leg: { ...leg.leg, mechanism: 'swap' } }), r.signal))
    const shib = { code: 'ETH_0_1', asset: 'SHIB' }
    await refusal(executor.start(confirmedLeg({ ...leg, leg: { ...leg.leg, from: shib, to: shib } }), r.signal))
    expect(r.eth.world.signs).toBe(0)
  })

  it('signs nothing for a mainnet payment while the light client that proves its receipt is off', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    r.settings.receiptsProvable = false
    await refusal(r.executor().start(leg, r.signal))
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses the Sepolia asset while the developer setting is off, and signs it while on', async () => {
    const r = rig()
    r.settings.testNetworks = true
    r.eth.world.chain = 11155111
    const sepolia = ethereumAsset('sepolia', 'USDC')
    const leg = await r.confirm(ask(sepolia, 1_000_000n), PAYEE)
    r.settings.testNetworks = false
    await refusal(r.executor().start(leg, r.signal))
    expect(r.eth.world.signs).toBe(0)
    r.settings.testNetworks = true
    const state = await r.executor().start(leg, r.signal)
    expect(state).toMatchObject({ chainId: 11155111, expected: { token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' } })
  })

  it('takes a Sepolia receipt without the light client only while the setting is on', async () => {
    const r = rig()
    r.settings.testNetworks = true
    r.eth.world.chain = 11155111
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(ethereumAsset('sepolia', 'ETH'), ONE_TENTH), PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: false })
    expect((await executor.advance(state, r.signal)).phase).toBe('done')
    r.settings.testNetworks = false
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('refuses a payment when the wallet reads another chain than the asset\'s', async () => {
    await unsigned((r) => { r.eth.world.chain = 11155111 })
  })

  it('offers no route and signs nothing at a fee cap above the bound, or without a fee', async () => {
    await unsigned((r) => { r.eth.world.fees = { ...FEES, maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n } })
    await unsigned((r) => { r.eth.world.fees = null })
  })

  it('refuses a gas estimate that is not a transfer\'s', async () => {
    await unsigned((r) => { r.eth.world.gas = 3_000_000 })
    await unsigned((r) => { r.eth.world.gas = 5 })
  })

  it('refuses an address that cannot pay the amount and the fee', async () => {
    await unsigned((r) => { r.eth.world.coin = ONE_TENTH })
  })

})

describe('whom the reads are for', () => {
  it('uses the ports of the paying site at every step, after a restart as before it', async () => {
    const r = rig()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    const state = await r.executor().start(leg, r.signal)
    expect(state.payer).toBe(PAYER.origin)
    expect(new Set(r.origins)).toEqual(new Set([PAYER.origin]))
    r.origins.length = 0
    await r.executor().advance(JSON.parse(JSON.stringify(state)) as typeof state, r.signal)
    expect(r.origins.length).toBeGreaterThan(0)
    expect(new Set(r.origins)).toEqual(new Set([PAYER.origin]))
  })
})

describe('a service that does not answer', () => {
  it('makes a leg that did not start, unavailable, and leaves a held state as it was', async () => {
    const r = rig()
    const executor = r.executor()
    const leg = await r.confirm(ask(ETH, ONE_TENTH), PAYEE)
    r.eth.port.balance = async () => { throw new PortError('unavailable') }
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('unavailable')
    expect(r.eth.world.signs).toBe(0)
    const healthy = rig()
    const state = await healthy.executor().start(await healthy.confirm(ask(ETH, ONE_TENTH), PAYEE), healthy.signal)
    healthy.eth.port.send = async () => { throw new Error('boom') }
    expect(await healthy.executor().advance(state, healthy.signal)).toEqual(state)
  })
})

describe('an Ether transfer whose send may have reached the node', () => {
  const MINUTE = 60_000
  /** A signed leg whose first send timed out, `ms` after signing, with the node having taken the bytes. */
  async function timedOut (r: Rig, ms: number): Promise<{ executor: LegExecutor, tried: LegState }> {
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + ms
    r.eth.world.sendError = new PortError('unknown')
    return { executor, tried: await executor.advance(signed, r.signal) }
  }

  it('waits, with its nonce still taken, when a send that timed out is followed by a refusal and the node does not list the bytes yet', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.clock.now = NOW + 10 * MINUTE + 5_000
    r.eth.world.sendError = new PortError('rejected')
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    expect(await waitsForAddress(async (signal) => await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
  })

  it('keeps the leg signed and stamps the time of a send that timed out', async () => {
    const r = rig()
    const { tried } = await timedOut(r, 9 * MINUTE + 50_000)
    expect(tried).toMatchObject({ phase: 'signed', signedAt: NOW, broadcastAt: NOW + 9 * MINUTE + 50_000 })
  })

  it('reads "did not accept" only a grace after the last send it tried, and then gives the nonce back', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.eth.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS
    expect((await executor.advance(tried, r.signal)).phase).toBe('signed')
    r.clock.now += 1
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: 'the network did not accept the payment' })
    r.eth.world.sendError = null
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(5)
  })

  it('moves on to broadcast when the node lists the bytes after the send that timed out', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.eth.world.sendError = new PortError('rejected')
    r.eth.world.known.add(tried.txid)
    r.clock.now += 15_000
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'broadcast', broadcastAt: NOW + 9 * MINUTE + 50_000 })
  })

  it('stamps nothing for a send that did nothing, so the grace still counts from signing', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + 9 * MINUTE + 50_000
    r.eth.world.sendError = new PortError('unavailable')
    expect(await executor.advance(signed, r.signal)).toEqual(signed)
    r.clock.now = NOW + 10 * MINUTE + 5_000
    r.eth.world.sendError = new PortError('rejected')
    expect((await executor.advance(signed, r.signal)).phase).toBe('failed')
  })

  it('waits after a resend that timed out, as after a first send that did', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal), r.signal)
    expect(sent).toMatchObject({ phase: 'broadcast', broadcastAt: NOW })
    r.clock.now = NOW + 20 * MINUTE
    r.eth.world.sendError = new PortError('unknown')
    const tried = await executor.advance(sent, r.signal)
    expect(tried).toMatchObject({ phase: 'broadcast', broadcastAt: r.clock.now })
    r.clock.now += 15_000
    r.eth.world.sendError = new PortError('rejected')
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.clock.now = NOW + 20 * MINUTE + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
  })

  it('waits after a resend the node took while it does not list the bytes yet', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal), r.signal)
    r.clock.now = NOW + 20 * MINUTE
    const again = await executor.advance(sent, r.signal)
    expect(r.eth.world.sent).toHaveLength(2)
    expect(again).toMatchObject({ phase: 'broadcast', broadcastAt: r.clock.now })
    r.clock.now += 15_000
    r.eth.world.sendError = new PortError('rejected')
    expect(await executor.advance(again, r.signal)).toEqual(again)
  })

  it('still fails a broadcast leg the network keeps refusing, a grace after the last send it took', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    r.eth.world.sendError = new PortError('rejected')
    expect((await executor.advance(sent, r.signal)).phase).toBe('failed')
  })

  it('reads the receipt in the step of a send that timed out, so a first send that was mined reads paid', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + MINUTE
    r.eth.world.sendError = new PortError('unknown')
    r.eth.world.receipts.set(signed.txid, { receipt: receiptOf(signed.txid, 1), verified: true })
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'done', delivered: ONE_TENTH.toString(), broadcastAt: NOW + MINUTE })
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('does not send again in the step of a send that timed out, and waits when no receipt is there', async () => {
    const r = rig()
    const { tried } = await timedOut(r, MINUTE)
    expect(r.eth.world.sent).toHaveLength(0)
    expect(r.eth.world.attempts).toHaveLength(1)
    expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW + MINUTE })
  })

  it('waits a grace after a relaunch even when the stamp of a send cut off at quit was never saved', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    // Sends did nothing for twenty minutes; the next was cut off by the quit and no state with a stamp reached the disk.
    r.clock.now = NOW + 21 * MINUTE
    const relaunched = r.executor()
    relaunched.adopt(signed)
    r.eth.world.sendError = new PortError('rejected')
    expect(await relaunched.advance(signed, r.signal)).toEqual(signed)
    expect(await waitsForAddress(async (signal) => await relaunched.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
    r.clock.now = NOW + 21 * MINUTE + REFUSAL_GRACE_MS
    expect((await relaunched.advance(signed, r.signal)).phase).toBe('signed')
    r.clock.now += 1
    expect((await relaunched.advance(signed, r.signal)).phase).toBe('failed')
  })

  it('waits a grace after a relaunch before it gives up a leg that was signed and not sent', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + 21 * MINUTE
    const relaunched = r.executor()
    expect(await relaunched.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now = NOW + 21 * MINUTE + REFUSAL_GRACE_MS
    expect(await relaunched.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await relaunched.abandon?.(signed, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/before it was sent/) })
  })

  it('waits a grace after a relaunch before it calls a sent leg dropped, whatever stamp the saved state holds', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal), r.signal)
    r.clock.now = NOW + 2 * REFUSAL_GRACE_MS
    const relaunched = r.executor()
    r.eth.world.sendError = new PortError('rejected')
    expect(await relaunched.advance(sent, r.signal)).toEqual(sent)
    r.clock.now += REFUSAL_GRACE_MS + 1
    expect((await relaunched.advance(sent, r.signal)).phase).toBe('failed')
  })

  it('is not given up unsent inside the grace of a send that timed out, and is a grace after it', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.eth.world.sendError = null
    r.clock.now = NOW + 10 * MINUTE + 5_000
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now = NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now += 1
    const gone = await executor.abandon?.(tried, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/before it was sent/) })
    expect((await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)).nonce).toBe(5)
  })
})
