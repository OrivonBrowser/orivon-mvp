import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { limitOf } from '../../../../payments/facilitators/thorchain-memo.js'
import { BTC_VAULT, ETH_DESTINATION, vault } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import { confirmedLeg, LegError, MAY_ARRIVE_FAILURE, REFUSAL_GRACE_MS, SPEND_READ_STEP_MS, SUPERSEDED_CONFIRMATIONS, SUPERSEDED_FAILURE, UnresolvedSendError } from '../executor.js'
import { dataOutputText } from '../thorchain-bitcoin.js'
import type { ThorchainState } from '../thorchain-state.js'
import { PortError } from '../ports.js'
import { UNREADABLE_REFUSAL } from '../unresolved-sends.js'
import { BTC_ADDRESS, fundedCoin, spenderOf } from './rig.js'
import { NOW, thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const WEI = 10n ** 17n

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

const outputsOf = (state: ThorchainState): { script: Uint8Array, amount: bigint }[] => [...(readSignedBitcoinTransaction(Uint8Array.from(Buffer.from(state.signedHex, 'hex')))?.outputs ?? [])]

describe('a Bitcoin deposit to THORChain', () => {
  it('signs once: the vault first, the memo this build wrote in one data output, the change last', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    expect(r.btc.world.signs).toBe(1)
    expect(r.btc.world.sent).toHaveLength(0)
    expect(state).toMatchObject({ executor: 'thorchain', phase: 'signed', network: 'bitcoin', from: BTC_ADDRESS, swap: { stage: 'deposit', source: 'BTC', refundTo: [BTC_ADDRESS], payout: { chain: 'ETH', kind: 'ether', destination: ETH_DESTINATION, minimum: leg.prepared.output.toString() } } })
    const outputs = outputsOf(state)
    expect(outputs).toHaveLength(3)
    expect(outputs[0]?.script).toEqual(decodeAddress(BTC_VAULT)?.script)
    expect(outputs[0]?.amount).toBe(leg.prepared.input)
    expect(dataOutputText(outputs[1]?.script ?? new Uint8Array())).toBe(`=:ETH.ETH:${ETH_DESTINATION}:${(leg.prepared.output / 10n ** 10n).toString()}`)
    expect(outputs[1]?.amount).toBe(0n)
    expect(state.expected).toEqual({ kind: 'bitcoin', to: BTC_VAULT, amount: leg.prepared.input.toString() })
  })

  it('writes the memo with the pinned short form of USDC, which fits the data output', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: USDC, amount: 100_000_000n }, ETH_DESTINATION)
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    const memo = dataOutputText(outputsOf(state)[1]?.script ?? new Uint8Array()) ?? ''
    expect(memo.startsWith('=:ETH.USDC-EB48:0x')).toBe(true)
    expect(new TextEncoder().encode(memo).length).toBeLessThanOrEqual(80)
    expect(state.swap.payout).toMatchObject({ kind: 'token', token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' })
  })

  it('refuses a prepared answer that is not the leg the person confirmed', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    for (const prepared of [{ ...leg.prepared, output: leg.prepared.output - 1n }, { ...leg.prepared, input: leg.prepared.input + 1n }]) {
      const changed = confirmedLeg({ leg: leg.leg, prepared, destination: leg.destination, payer: leg.payer })
      expect((await refusal(r.executor().start(changed, r.signal))).reason).toMatch(/amounts/)
    }
    expect(r.btc.world.signs).toBe(0)
  })

  it('asks the node for the destination only now, after the person has paid, and never for the quote', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const before = r.node.quotes.length
    await r.executor().start(leg, r.signal)
    expect(r.node.quotes.slice(0, before).every((asked) => asked.destination === undefined || asked === r.node.quotes[before - 1])).toBe(true)
    const final = r.node.quotes[r.node.quotes.length - 1]
    expect(final).toMatchObject({ destination: ETH_DESTINATION })
    expect(final?.refundAddress).toBeUndefined()
    expect(final?.toleranceBps).toBeUndefined()
  })

  it('reads the vault again and deposits to the one listed now, not the one the quote named', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const moved = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
    r.node.vaults = [vault('BTC', { address: moved }), vault('ETH')]
    const state = await r.executor().start(leg, r.signal)
    expect(outputsOf(state as ThorchainState)[0]?.script).toEqual(decodeAddress(moved)?.script)
  })

  it('refuses while THORChain has paused trading, halted the chain, or listed an unusable vault', async () => {
    for (const bad of [vault('BTC', { halted: true }), vault('BTC', { globalTradingPaused: true }), vault('BTC', { chainTradingPaused: true }), vault('BTC', { address: 'not-an-address' })]) {
      const r = thorRig()
      const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
      r.node.vaults = [bad, vault('ETH')]
      expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
      expect(r.btc.world.signs).toBe(0)
    }
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.node.vaults = [vault('BTC'), vault('ETH', { chainTradingPaused: true })]
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
  })

  it('refuses when the node writes a memo for another destination, an affiliate, or a swap that is not the one asked', async () => {
    const memos = ['=:ETH.ETH:0x3333333333333333333333333333333333333333:1', '=:ETH.ETH:0x2222222222222222222222222222222222222222:1:thor1affiliate:50', '=:BTC.BTC:0x2222222222222222222222222222222222222222:1', 'ADD:ETH.ETH']
    for (const memo of memos) {
      const r = thorRig()
      const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
      r.node.shape = (quote, request) => request.destination === undefined ? quote : { ...quote, memo }
      expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
      expect(r.btc.world.signs).toBe(0)
    }
  })

  it('refuses when the price has moved below what the person confirmed', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.node.shape = (quote, request) => request.destination === undefined ? quote : { ...quote, expectedAmountOut: quote.expectedAmountOut / 2n }
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/price moved/)
    expect(limitOf(1_000n)).toBeLessThan(1_000n)
  })

  it('refuses an amount under THORChain\'s dust threshold, which it would ignore and keep', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.node.shape = (quote, request) => request.destination === undefined ? quote : { ...quote, dustThreshold: 10n ** 12n }
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/below what THORChain takes in/)
  })

  it('refuses a fee rate below THORChain\'s, which it would not carry', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.node.vaults = [vault('BTC', { gasRate: 400n }), vault('ETH')]
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/below the rate THORChain asks/)
  })

  it('refuses a wallet that builds anything but the vault, the memo and its own change', async () => {
    const shapes: [string, (outputs: { script: Uint8Array, amount: bigint }[]) => { script: Uint8Array, amount: bigint }[]][] = [
      ['the vault is not first', ([vaultOut, data, change]) => [data as never, vaultOut as never, change as never]],
      ['another memo', ([vaultOut, data, change]) => [vaultOut as never, { ...(data as never as { script: Uint8Array, amount: bigint }), script: Uint8Array.from([0x6a, 3, 0x41, 0x42, 0x43]) }, change as never]],
      ['a second data output', ([vaultOut, data, change]) => [vaultOut as never, data as never, data as never, change as never]],
      ['a payment to someone else', ([vaultOut, data, change]) => [vaultOut as never, data as never, { script: decodeAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')?.script ?? new Uint8Array(), amount: (change as never as { amount: bigint }).amount }]],
      ['less than the vault is owed', ([vaultOut, data, change]) => [{ ...(vaultOut as never as { script: Uint8Array, amount: bigint }), amount: 1n }, data as never, change as never]]
    ]
    for (const [, tamper] of shapes) {
      const r = thorRig()
      const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
      r.chain.tamper = tamper
      expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
      expect(r.btc.world.signs).toBe(0)
    }
  })

  it('refuses a fee that eats the deposit, and a wallet that signs something else than it built', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.btc.world.feeSats = 200_000n
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/fee/)
    const t = thorRig()
    const second = await t.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    t.btc.world.tamperOutputs = (outputs) => outputs.map((output, at) => at === 0 ? { ...output, amount: output.amount + 1n } : output)
    expect((await refusal(t.executor().start(second, t.signal))).reason).toMatch(/not the payment/)
  })

  it('refuses a signed deposit that spends other coins than the ones it was judged on', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    r.btc.world.signInputs = () => [`${fundedCoin(2).txid}:0`]
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/not the payment/)
  })

  it('sends the held bytes again after a restart and never signs twice', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const state = await r.executor().start(leg, r.signal)
    const stored = JSON.parse(JSON.stringify(state)) as ThorchainState
    const resumed = await r.executor().advance(stored, r.signal)
    expect(resumed.phase).toBe('broadcast')
    expect(bytesToHex(r.btc.world.sent[0] ?? new Uint8Array())).toBe(state.signedHex)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is deposited when the node reports it mined, and then waits for the payout', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
    const state = await r.executor().start(leg, r.signal)
    r.btc.world.confirmations.set(state.txid, 1)
    const next = await r.executor().advance(state, r.signal) as ThorchainState
    expect(next).toMatchObject({ phase: 'confirming', swap: { stage: 'swapping' } })
    // The Bitcoin deposit being mined delivered nothing to the payout's destination yet.
    expect(next.delivered).toBeUndefined()
    expect(r.chain.statusFor).toEqual([])
  })
})

describe('a Bitcoin deposit held before it is sent', () => {
  async function held () {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION), r.signal) as ThorchainState
    return { r, executor, state }
  }

  it.each([
    ['the vault was retired', (r: Awaited<ReturnType<typeof held>>['r']) => { r.node.vaults = [vault('BTC', { address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }), vault('ETH')] }],
    ['trading was paused', (r: Awaited<ReturnType<typeof held>>['r']) => { r.node.vaults = [vault('BTC', { chainTradingPaused: true }), vault('ETH')] }],
    ['the chain was halted', (r: Awaited<ReturnType<typeof held>>['r']) => { r.node.vaults = [vault('BTC', { halted: true }), vault('ETH')] }]
  ])('is not sent when %s, waits right after signing, and ends unsent once nothing could still be about to show', async (_name, change) => {
    const { r, executor, state } = await held()
    change(r)
    // Right after signing nothing says the bytes were not sent (a crash can come between a first send and its save), so the leg waits.
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is not sent when it was signed long ago', async () => {
    const { r, executor, state } = await held()
    r.clock.now += 11 * 60_000
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('waits when the vaults cannot be read, and sends a transaction the network already knows', async () => {
    const { r, executor, state } = await held()
    r.ports.thornode.inboundAddresses = async () => { throw new Error('down') }
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.btc.world.sent).toHaveLength(0)
    r.node.vaults = [vault('BTC', { address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }), vault('ETH')]
    r.btc.world.confirmations.set(state.txid, 1)
    expect((await executor.advance(state, r.signal)).phase).not.toBe('failed')
  })
})

describe('a Bitcoin deposit whose sends the node refuses or leaves unanswered', () => {
  async function held () {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION), r.signal) as ThorchainState
    return { r, executor, state }
  }

  it('is stamped by the first send the node refused and then waited on, however often a refused send is tried after it, since the bytes may have left', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 200_000
    const stamped = await executor.advance(state, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW + 200_000, swap: state.swap })
    for (const at of [400_000, 590_000, REFUSAL_GRACE_MS + 200_001]) {
      r.clock.now = NOW + at
      expect(await executor.advance(stamped, r.signal)).toEqual(stamped)
    }
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is stamped by a send that timed out, and is not ended as unsent after the grace while its coin is unspent', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('unknown')
    r.clock.now = NOW + 400_000
    const tried = await executor.advance(state, r.signal)
    expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW + 400_000 })
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 400_000 + REFUSAL_GRACE_MS
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.clock.now += 1
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
  })

  it('is ended, once a grace after its send has passed, only when a block holds another transaction that spends its coin', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(state, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    r.btc.world.outspends.set(`${fundedCoin(1).txid}:0`, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS - 1 })
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(`${fundedCoin(1).txid}:0`, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE, swap: state.swap })
  })

  it('is given up after the three days with words that say it may still arrive', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(state, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: MAY_ARRIVE_FAILURE, swap: state.swap })
  })

  it('is neither sent again nor ended as unsent when the vault it was sent to is no longer named, once it was tried', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(state, r.signal)
    r.node.vaults = [vault('BTC', { address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }), vault('ETH')]
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    expect(r.btc.world.sent).toHaveLength(0)
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(`${fundedCoin(1).txid}:0`, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE })
  })
})

describe('a Bitcoin deposit given up when the site stops accepting the payment', () => {
  async function held () {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION), r.signal) as ThorchainState
    return { r, executor, state }
  }

  it('is failed, with its swap kept and nothing sent, when the network does not know the bytes', async () => {
    const { r, executor, state } = await held()
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', txid: state.txid, swap: state.swap })
    expect(gone?.failure).toMatch(/before it was sent/)
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is left as it is when the network holds the bytes, waits inside the grace and when the node cannot say, and refuses a leg that is not its own', async () => {
    const { r, executor, state } = await held()
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.clock.now += 1
    r.btc.port.confirmations = async () => { throw new PortError('unavailable') }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.btc.port.confirmations = async (txid) => r.btc.world.confirmations.get(txid) ?? null
    r.btc.world.confirmations.set(state.txid, 0)
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    await expect(executor.abandon?.({ ...state, executor: 'uniswap' }, r.signal)).rejects.toBeInstanceOf(LegError)
  })
})

describe('a Bitcoin deposit that the network has not shown, among the sends of this launch', () => {
  const REQUEST = { from: BITCOIN_ASSET, to: ETH, amount: WEI }
  const COIN = `${fundedCoin(1).txid}:0`
  const rejectedFirst = (r: ReturnType<typeof thorRig>): void => { r.btc.world.sendError = new PortError('rejected') }

  /** A deposit from the first coin whose first send timed out and that no node showed for three days: given up as one that may still arrive. */
  async function mayArrive (r: ReturnType<typeof thorRig>, executor: ReturnType<ReturnType<typeof thorRig>['executor']>): Promise<ThorchainState> {
    const signed = await executor.start(await r.confirm(REQUEST, ETH_DESTINATION), r.signal) as ThorchainState
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(signed, r.signal)
    rejectedFirst(r)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    const given = await executor.advance(tried, r.signal) as ThorchainState
    expect(given).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
    r.btc.world.sendError = null
    return given
  }

  it('holds its coin in the ledger of the executor, so that a second deposit from other coins is refused and nothing is signed for it', async () => {
    const r = thorRig()
    const executor = r.executor()
    await mayArrive(r, executor)
    r.btc.world.coins = [fundedCoin(2)]
    // The quote of the new deposit is read at the time it was made; the ledger does not depend on the clock.
    r.clock.now = NOW
    const error = await refusal(executor.start(await r.confirm(REQUEST, ETH_DESTINATION), r.signal))
    expect(error).toBeInstanceOf(UnresolvedSendError)
    expect(error.reason).toBe(UNREADABLE_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('keeps its coin held when the runner lets it go for a reason other than a dismissal, and lets it go when the person dismissed it', async () => {
    const r = thorRig()
    const executor = r.executor()
    const given = await mayArrive(r, executor)
    r.btc.world.coins = [fundedCoin(2)]
    r.clock.now = NOW
    executor.release?.(given)
    expect((await refusal(executor.start(await r.confirm(REQUEST, ETH_DESTINATION), r.signal))).reason).toBe(UNREADABLE_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
    executor.release?.(given, true)
    expect(await executor.start(await r.confirm(REQUEST, ETH_DESTINATION), r.signal)).toMatchObject({ phase: 'signed' })
    expect(r.btc.world.signs).toBe(2)
  })

  it('waits for a spender nothing proves: one signed with another key, one whose bytes are not served', async () => {
    const r = thorRig()
    const executor = r.executor()
    const given = await mayArrive(r, executor)
    r.clock.now += SPEND_READ_STEP_MS
    const stranger = spenderOf(r.btc.world, fundedCoin(1), { key: Uint8Array.from({ length: 32 }, (_, at) => at + 90) })
    r.btc.world.outspends.set(COIN, { spent: true, txid: stranger.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.watch?.(given, r.signal)).toEqual(given)
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: 'aa'.repeat(32), confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.watch?.(given, r.signal)).toEqual(given)
  })

  it('is ended by a replacement deposit of this launch that spends its coin, whatever the node serves, and not by one of this launch that spends other coins', async () => {
    const r = thorRig()
    const executor = r.executor()
    // An earlier deposit of this launch from the second coin, mined: it spends nothing of the first.
    r.btc.world.coins = [fundedCoin(2)]
    const other = await executor.start(await r.confirm(REQUEST, ETH_DESTINATION), r.signal)
    r.btc.world.confirmations.set(other.txid, 1)
    await executor.advance(other, r.signal)
    r.btc.world.coins = [fundedCoin(1)]
    const given = await mayArrive(r, executor)
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: other.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.watch?.(given, r.signal)).toEqual(given)
    // A replacement spends the first coin, is sent and mined by this executor, and the node serves nothing of it.
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    r.clock.now = NOW
    const replacement = await executor.start(await r.confirm({ ...REQUEST, amount: WEI * 2n }, ETH_DESTINATION), r.signal)
    expect(replacement.txid).not.toBe(given.txid)
    r.btc.world.confirmations.set(replacement.txid, SUPERSEDED_CONFIRMATIONS)
    await executor.advance(replacement, r.signal)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 3 * SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: replacement.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.watch?.(given, r.signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
  })

  it('is not ended by a replacement deposit of this launch that was tried and that no node shows', async () => {
    const r = thorRig()
    const executor = r.executor()
    const given = await mayArrive(r, executor)
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    r.clock.now = NOW
    const replacement = await executor.start(await r.confirm({ ...REQUEST, amount: WEI * 2n }, ETH_DESTINATION), r.signal)
    expect(replacement.txid).not.toBe(given.txid)
    r.btc.world.sendError = new PortError('unknown')
    expect((await executor.advance(replacement, r.signal)).phase).toBe('signed')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 3 * SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: replacement.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.watch?.(given, r.signal)).toEqual(given)
  })
})
