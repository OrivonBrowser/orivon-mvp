import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION, ETH_DESTINATION, ROUTER, USDC as USDC_CONTRACT } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../../wallet/btc/btc-build.js'
import type { BitcoinTransaction } from '../thorchain-ports.js'
import { BTC_ADDRESS, ETH_ADDRESS } from './rig.js'
import { deposited, failedLog, memoIdOf, out, payoutLog, routerReceipt, status, thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const OUT_ID = 'ab'.repeat(32)
const SATS = 50_000n
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

const bitcoinOut = (over: Partial<BitcoinTransaction> & { to?: string, amount?: bigint, memo?: string | null } = {}): BitcoinTransaction => {
  const { to = BTC_DESTINATION, amount = 10n ** 6n, memo = null, ...rest } = over
  return {
    txid: OUT_ID,
    confirmations: 1,
    outputs: [{ script: decodeAddress(to)?.script ?? new Uint8Array(), amount }, ...(memo === null ? [] : [{ script: dataScriptOf(text(memo)), amount: 0n }])],
    ...rest
  }
}

describe('a swap paid out on Ethereum', () => {
  const request = { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }

  it('is done when the router\'s receipt shows the payout to the destination tied to this deposit, at least the least confirmed', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, ETH_DESTINATION)
    r.chain.status = status([out('ETH', OUT_ID)])
    // THORChain pays out what it swapped, which can be more than the least confirmed: what the next leg may spend is what arrived.
    const paid = BigInt(state.swap.payout.minimum) + 7n
    r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${memoIdOf(state)}`, amount: paid })]), verified: true })
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', delivered: paid.toString() })
    expect(r.chain.statusFor).toEqual([state.txid])
  })

  it('is not done on a node\'s word: an id the chain does not show, a payment to someone else, another deposit\'s memo, a short amount, another contract, a reverted or unchecked receipt', async () => {
    const good = (id: string): Parameters<typeof payoutLog>[1] => ({ memo: `OUT:${id}` })
    const cases: [string, (id: string, minimum: bigint) => ReturnType<typeof routerReceipt> | null, boolean?][] = [
      ['nothing on the chain', () => null],
      ['another payee', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum, to: '0x3333333333333333333333333333333333333333' })])],
      ['another deposit', (_id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${'F'.repeat(64)}`, amount: minimum })])],
      ['the refund memo', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `REFUND:${id}`, amount: minimum })])],
      ['a short amount', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum - 1n })])],
      ['another asset', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum, asset: USDC_CONTRACT })])],
      ['another contract', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog('0x5555555555555555555555555555555555555555', { ...good(id), amount: minimum })])],
      ['a reverted transaction', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum })], 0)],
      ['the hash of another transaction', (id, minimum) => routerReceipt(`0x${'cd'.repeat(32)}`, [payoutLog(ROUTER, { ...good(id), amount: minimum })])],
      ['a send the router bounced back to the vault', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum }), failedLog(ROUTER, { ...good(id), amount: minimum })])],
      ['a receipt the light client did not check', (id, minimum) => routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { ...good(id), amount: minimum })]), false]
    ]
    for (const [name, receipt, verified] of cases) {
      const r = thorRig()
      const { state, executor } = await deposited(r, request, ETH_DESTINATION)
      r.chain.status = status([out('ETH', OUT_ID)])
      const made = receipt(memoIdOf(state), BigInt(state.swap.payout.minimum))
      if (made !== null) r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: made, verified: verified ?? true })
      const next = await executor.advance(state, r.signal)
      expect({ name, phase: next.phase }).toEqual({ name, phase: 'confirming' })
    }
  })

  it('is still done when the bounce the router wrote was another payee\'s, or came from another contract', async () => {
    for (const bounced of [{ to: '0x3333333333333333333333333333333333333333' }, { router: '0x5555555555555555555555555555555555555555' }]) {
      const r = thorRig()
      const { state, executor } = await deposited(r, request, ETH_DESTINATION)
      r.chain.status = status([out('ETH', OUT_ID)])
      const minimum = BigInt(state.swap.payout.minimum)
      r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${memoIdOf(state)}`, amount: minimum }), failedLog(bounced.router ?? ROUTER, { memo: `OUT:${memoIdOf(state)}`, amount: minimum, ...(bounced.to === undefined ? {} : { to: bounced.to }) })]), verified: true })
      expect((await executor.advance(state, r.signal)).phase).toBe('done')
    }
  })

  it('waits while the node knows nothing of the deposit, and when it names an id that is not an id', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, ETH_DESTINATION)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    r.chain.status = status([out('ETH', 'not-an-id-at-all-but-long-enough-xx'), out('LTC', OUT_ID)])
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('is failed, with the deposit sent back, when a refund to the paying address is seen on Bitcoin', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, ETH_DESTINATION)
    r.chain.status = status([out('BTC', OUT_ID, 'refund')])
    r.chain.bitcoin.set(OUT_ID, bitcoinOut({ to: BTC_ADDRESS, memo: `REFUND:${memoIdOf(state)}` }))
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/sent the deposit back/) })
  })

  it('is not failed by a refund that was not to the paying address, or that is not tied to this deposit', async () => {
    for (const refund of [bitcoinOut({ to: BTC_DESTINATION, memo: 'REFUND:0' }), bitcoinOut({ to: BTC_ADDRESS, memo: `REFUND:${'F'.repeat(64)}` }), bitcoinOut({ to: BTC_ADDRESS, memo: null })]) {
      const r = thorRig()
      const { state, executor } = await deposited(r, request, ETH_DESTINATION)
      r.chain.status = status([out('BTC', OUT_ID, 'refund')])
      r.chain.bitcoin.set(OUT_ID, refund)
      expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    }
  })
})

describe('a swap paid out on Bitcoin', () => {
  const request = { from: ETH, to: BITCOIN_ASSET, amount: SATS }

  it('is done when a confirmed transaction pays the destination at least the least confirmed, with the memo that ties it to this deposit', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, BTC_DESTINATION)
    r.chain.status = status([out('BTC', OUT_ID)])
    const paid = BigInt(state.swap.payout.minimum) + 11n
    r.chain.bitcoin.set(OUT_ID, bitcoinOut({ amount: paid, memo: `OUT:${memoIdOf(state)}` }))
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', delivered: paid.toString() })
  })

  it('is not done on a node\'s word: another payee, another memo, a short amount, no memo, two memos, no confirmation, a txid that is not the one asked', async () => {
    const memo = (state: { txid: string }): string => `OUT:${state.txid.replace(/^0x/, '').toUpperCase()}`
    const cases: [string, (state: { txid: string, minimum: bigint }) => BitcoinTransaction][] = [
      ['another payee', (s) => bitcoinOut({ to: BTC_ADDRESS, amount: s.minimum, memo: memo(s) })],
      ['another deposit', (s) => bitcoinOut({ amount: s.minimum, memo: `OUT:${'F'.repeat(64)}` })],
      ['a short amount', (s) => bitcoinOut({ amount: s.minimum - 1n, memo: memo(s) })],
      ['no memo', (s) => bitcoinOut({ amount: s.minimum })],
      ['no confirmation', (s) => bitcoinOut({ amount: s.minimum, memo: memo(s), confirmations: 0 })],
      ['another transaction', (s) => bitcoinOut({ amount: s.minimum, memo: memo(s), txid: 'cd'.repeat(32) })],
      ['two memos', (s) => ({ ...bitcoinOut({ amount: s.minimum, memo: memo(s) }), outputs: [...bitcoinOut({ amount: s.minimum, memo: memo(s) }).outputs, { script: dataScriptOf(text(memo(s))), amount: 0n }] })]
    ]
    for (const [name, made] of cases) {
      const r = thorRig()
      const { state, executor } = await deposited(r, request, BTC_DESTINATION)
      r.chain.status = status([out('BTC', OUT_ID)])
      r.chain.bitcoin.set(OUT_ID, made({ txid: state.txid, minimum: BigInt(state.swap.payout.minimum) }))
      expect({ name, phase: (await executor.advance(state, r.signal)).phase }).toEqual({ name, phase: 'confirming' })
    }
  })

  it('is failed when the router refunds the deposit to the paying address, and not when it pays someone else', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, BTC_DESTINATION)
    r.chain.status = status([out('ETH', OUT_ID, 'refund')])
    r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `REFUND:${memoIdOf(state)}`, to: ETH_ADDRESS, amount: 1n })]), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')

    const other = thorRig()
    const second = await deposited(other, request, BTC_DESTINATION)
    other.chain.status = status([out('ETH', OUT_ID, 'refund')])
    other.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `REFUND:${memoIdOf(second.state)}`, to: '0x3333333333333333333333333333333333333333', amount: 1n })]), verified: true })
    expect((await second.executor.advance(second.state, other.signal)).phase).toBe('confirming')
  })

  it('does not look again at a leg that is done or failed', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, request, BTC_DESTINATION)
    const finished = { ...state, phase: 'done' as const }
    expect(await executor.advance(finished, r.signal)).toBe(finished)
    expect(r.chain.statusFor).toEqual([])
  })
})

describe('a swap paid out in USDC', () => {
  it('requires the pinned token in the payout', async () => {
    const r = thorRig()
    const { state, executor } = await deposited(r, { from: BITCOIN_ASSET, to: USDC, amount: 100_000_000n }, ETH_DESTINATION)
    r.chain.status = status([out('ETH', OUT_ID)])
    const minimum = BigInt(state.swap.payout.minimum)
    r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${memoIdOf(state)}`, amount: minimum })]), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    r.eth.world.receipts.set(`0x${OUT_ID}`, { receipt: routerReceipt(`0x${OUT_ID}`, [payoutLog(ROUTER, { memo: `OUT:${memoIdOf(state)}`, amount: minimum, asset: USDC_CONTRACT })]), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('done')
  })
})
