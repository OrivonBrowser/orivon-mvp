// `window.ethereum`'s EIP-5792 methods, carried out over the wallet's own calls: a batch is asked of the person once, as the `series` group of ETH_0_1 and one sheet, runs as a
// series, and is read back by the id the browser gave, for the origin that asked and no other.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { callsIdOf } from '../../../wallet/compat/eip5792.js'
import { CONNECTED, HASH, MINE, ORIGIN, OTHER, RAW, handlerOf, ok, refused, row, worldOf } from './compat-ethereum-support.js'
import type { World, WorldOptions } from './compat-ethereum-support.js'

const SERIES = row('ETH_0_1', 'series')
const SERIES_ID = '3f2b8c1e-6a4d-4e79-9c0a-0b6d1f2a7e55'
const TARGET = '0x00000000000000000000000000000000000000c1'
const BLOCK = `0x${'ab'.repeat(32)}`
const HASHES = [`0x${'01'.repeat(32)}`, `0x${'02'.repeat(32)}`, `0x${'03'.repeat(32)}`]

const batch = (over: Record<string, unknown> = {}): { method: string, params: unknown[] } => ({
  method: 'wallet_sendCalls',
  params: [{ version: '2.0.0', from: MINE, chainId: '0x1', atomicRequired: false, calls: [{ to: TARGET, data: '0x095ea7b3' }, { to: OTHER, value: '0x1' }, { to: TARGET, data: '0xdeadbeef' }], ...over }]
})

const waiting = { state: 'waiting', hash: null, block: null, cost: null, reason: null, check: null, error: null }
const minedStep = (at: number): object => ({ state: 'mined', hash: HASHES[at], block: 100 + at, cost: '0x1', reason: null, check: null, error: null })
const recordOf = (state: string, steps: object[]): object => ({ id: SERIES_ID, state, chainId: 1, steps })
const receiptOf = (at: number): object => ({
  transactionHash: HASHES[at], blockHash: BLOCK, blockNumber: 100 + at, status: 1, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: []
})

/** What the browser's own calls answer: the series it starts and reads, and the node's receipts. */
function answers (state: { record?: object | null, started?: unknown[] } = {}): NonNullable<WorldOptions['call']> {
  return (code, fn, args) => {
    if (fn === 'getAddresses') return [MINE]
    if (fn === 'sendSeries') {
      state.started?.push(args[0])
      return recordOf('sending', [waiting, waiting, waiting])
    }
    if (fn === 'seriesStatus') return args[0] === SERIES_ID ? (state.record ?? recordOf('sending', [waiting, waiting, waiting])) : null
    if (fn === 'getTransactionReceipt') {
      const at = HASHES.indexOf(String(args[0]))
      return at < 0 ? null : receiptOf(at)
    }
    return code === 'ETH_0_1' ? RAW : HASH
  }
}

const noSigning = (world: World): void => {
  expect(world.calls.some((call) => ['signTransaction', 'signTransactions', 'sendRawTransaction', 'signMessage'].includes(call.fn))).toBe(false)
}

const SEPOLIA_BATCH = { chainId: '0xaa36a7' }
const onSepolia = async (): Promise<number> => await Promise.resolve(11_155_111)

describe('on a wallet that is on Sepolia', () => {
  it('says the browser is not atomic for Sepolia alone, whichever chains the site lists', async () => {
    const { handle } = handlerOf({ chain: onSepolia })
    const world = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE] }, world.tools)).toEqual(ok({ '0xaa36a7': { atomic: { status: 'unsupported' } } }))
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE, ['0x1', '0xaa36a7']] }, world.tools)).toEqual(ok({ '0xaa36a7': { atomic: { status: 'unsupported' } } }))
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE, ['0x1']] }, world.tools)).toEqual(ok({}))
  })

  it('starts a batch that names Sepolia as a series on Sepolia, and refuses one that names mainnet with 5710 before any question', async () => {
    const { handle } = handlerOf({ chain: onSepolia })
    const started: unknown[] = []
    const world = worldOf({ held: CONNECTED, call: answers({ started }) })
    expect(await handle(ORIGIN, batch({ chainId: '0x1' }), world.tools)).toEqual(refused(5710))
    expect(world.asks).toEqual([])
    expect(started).toEqual([])
    expect(await handle(ORIGIN, batch(SEPOLIA_BATCH), world.tools)).toEqual(ok({ id: callsIdOf(SERIES_ID) }))
    expect(started).toMatchObject([{ chainId: 11_155_111 }])
  })

  it('refuses a batch that names Sepolia with 5710 when the wallet is on mainnet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, batch(SEPOLIA_BATCH), world.tools)).toEqual(refused(5710))
  })
})

describe('wallet_getCapabilities', () => {
  it('answers that the browser is not atomic, to a site connected with the address it asks about, with no question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE] }, world.tools)).toEqual(ok({ '0x1': { atomic: { status: 'unsupported' } } }))
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE.toLowerCase(), ['0x1', '0x89']] }, world.tools)).toEqual(ok({ '0x1': { atomic: { status: 'unsupported' } } }))
    expect(world.asks).toEqual([])
  })

  it('answers 4100 to a site that is not connected and to an address the site was not given, and says nothing of the browser to either', async () => {
    const { handle } = handlerOf()
    const alone = worldOf({ call: answers() })
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [MINE] }, alone.tools)).toEqual(refused(4100))
    expect(alone.calls).toEqual([])
    const other = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, { method: 'wallet_getCapabilities', params: [OTHER] }, other.tools)).toEqual(refused(4100))
  })
})

describe('wallet_sendCalls', () => {
  it('asks once for the series group, then starts a series of the three calls, in order, and answers its id and nothing else', async () => {
    const { handle } = handlerOf()
    const started: unknown[] = []
    const world = worldOf({ held: CONNECTED, call: answers({ started }) })
    expect(await handle(ORIGIN, batch(), world.tools)).toEqual(ok({ id: callsIdOf(SERIES_ID) }))
    expect(world.asks).toEqual([{ codes: ['ETH_0_1'], groups: ['series'] }])
    expect(started).toEqual([{
      chainId: 1,
      steps: [
        { to: TARGET, data: new Uint8Array([0x09, 0x5e, 0xa7, 0xb3]) },
        { to: OTHER, value: '0x1' },
        { to: TARGET, data: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) }
      ]
    }])
    // The browser signs and sends the series itself: this handler never signs a transaction or hands one to the network.
    noSigning(world)
    expect(world.calls.filter((call) => call.fn === 'sendSeries')).toEqual([{ code: 'ETH_0_1', fn: 'sendSeries', args: [expect.any(Object)] }])
  })

  it('does not ask again once the group is held, and takes the address in any case', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await handle(ORIGIN, batch({ from: MINE.toLowerCase() }), world.tools)).toEqual(ok({ id: callsIdOf(SERIES_ID) }))
    expect(world.asks).toEqual([])
  })

  it('refuses a from the site was not given with 4100, before any question and any call', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, batch({ from: OTHER }), world.tools)).toEqual(refused(4100))
    expect(world.asks).toEqual([])
    expect(world.calls.map((call) => call.fn)).toEqual(['getAddresses'])
  })

  it('refuses a site that is not connected with 4100, with no question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ call: answers() })
    expect(await handle(ORIGIN, batch(), world.tools)).toEqual(refused(4100))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('refuses atomicRequired, an unserved chain, a capability it lacks and nine calls with the EIP\'s codes, before any question or call', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: answers() })
    expect(await handle(ORIGIN, batch({ atomicRequired: true }), world.tools)).toEqual(refused(5760))
    expect(await handle(ORIGIN, batch({ chainId: '0x89' }), world.tools)).toEqual(refused(5710))
    expect(await handle(ORIGIN, batch({ capabilities: { paymasterService: { url: 'https://p.example' } } }), world.tools)).toEqual(refused(5700))
    expect(await handle(ORIGIN, batch({ calls: Array.from({ length: 9 }, () => ({ to: TARGET })) }), world.tools)).toEqual(refused(5740))
    expect(await handle(ORIGIN, batch({ calls: [] }), world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers 4001 and starts nothing when the person declines the group, or the page stopped waiting during the question', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ held: CONNECTED, ask: () => {}, call: answers() })
    expect(await handle(ORIGIN, batch(), declined.tools)).toEqual(refused(4001))
    expect(declined.calls.some((call) => call.fn === 'sendSeries')).toBe(false)
    const gone = worldOf({ held: CONNECTED, ask: (_codes, _groups, w) => { w.abandon.abort(); w.held.add(SERIES) }, call: answers() })
    expect(await handle(ORIGIN, batch(), gone.tools)).toEqual(refused(4001))
    expect(gone.calls.some((call) => call.fn === 'sendSeries')).toBe(false)
  })

  it('answers what the series itself was refused with: 4001 for a Reject or a sheet that closed, -32602 for a series it cannot build, -32005 and 4900 as a send does', async () => {
    const { handle } = handlerOf()
    for (const [code, expected] of [['denied', 4001], ['closed', 4001], ['invalid', -32602], ['limit', -32005], ['unavailable', 4900], ['timeout', -32603]] as const) {
      const world = worldOf({ held: [...CONNECTED, SERIES], call: (_code, fn) => { if (fn === 'getAddresses') return [MINE]; throw fail(code, 'x') } })
      expect(await handle(ORIGIN, batch(), world.tools), code).toEqual(refused(expected))
    }
  })
})

describe('the id of a batch the site chose', () => {
  it('answers the id the site gave and reads the series by it, for that origin only', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await handle(ORIGIN, batch({ id: 'order-7' }), world.tools)).toEqual(ok({ id: 'order-7' }))
    const status = await handle(ORIGIN, { method: 'wallet_getCallsStatus', params: ['order-7'] }, world.tools)
    expect(status).toMatchObject({ ok: true, result: { id: 'order-7', status: 100 } })
    const elsewhere = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await handle('https://other.example', { method: 'wallet_getCallsStatus', params: ['order-7'] }, elsewhere.tools)).toEqual(refused(5730))
    expect(elsewhere.calls).toEqual([])
  })

  it('refuses an id that names a batch that is still known with 5720, and takes it again once the record is gone', async () => {
    const { handle } = handlerOf()
    let known = true
    const world = worldOf({ held: [...CONNECTED, SERIES], call: (code, fn, args, w) => fn === 'seriesStatus' ? (known ? recordOf('sending', [waiting]) : null) : answers()(code, fn, args, w) })
    expect(await handle(ORIGIN, batch({ id: 'order-7' }), world.tools)).toEqual(ok({ id: 'order-7' }))
    const before = world.calls.filter((call) => call.fn === 'sendSeries').length
    expect(await handle(ORIGIN, batch({ id: 'order-7' }), world.tools)).toEqual(refused(5720))
    expect(world.calls.filter((call) => call.fn === 'sendSeries')).toHaveLength(before)
    known = false
    expect(await handle(ORIGIN, batch({ id: 'order-7' }), world.tools)).toEqual(ok({ id: 'order-7' }))
  })

  it('refuses the id the browser gave a batch of the same origin, so a chosen id never stands for another batch', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await handle(ORIGIN, batch({ id: callsIdOf(SERIES_ID) }), world.tools)).toEqual(refused(5720))
  })
})

describe('wallet_getCallsStatus', () => {
  const status = async (world: World, id: string, origin = ORIGIN): Promise<unknown> => await handlerOf().handle(origin, { method: 'wallet_getCallsStatus', params: [id] }, world.tools)

  it('reads the series by the id it gave and answers a batch that is going on as pending, without a read of the chain', async () => {
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await status(world, callsIdOf(SERIES_ID))).toEqual(ok({ version: '2.0.0', id: callsIdOf(SERIES_ID), chainId: '0x1', status: 100, atomic: false, receipts: [] }))
    expect(world.calls.map((call) => `${call.code}.${call.fn}`)).toEqual(['ETH_0_1.seriesStatus'])
  })

  it('answers a batch whose steps are all in blocks as confirmed, with each receipt read from the node by the hash the record holds', async () => {
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers({ record: recordOf('done', [minedStep(0), minedStep(1), minedStep(2)]) }) })
    const answer = await status(world, callsIdOf(SERIES_ID)) as { ok: boolean, result: { status: number, atomic: boolean, receipts: Array<{ transactionHash: string, status: string, blockNumber: string, gasUsed: string }> } }
    expect(answer.result.status).toBe(200)
    expect(answer.result.atomic).toBe(false)
    expect(answer.result.receipts.map((receipt) => receipt.transactionHash)).toEqual(HASHES)
    expect(answer.result.receipts[0]).toEqual({ logs: [], status: '0x1', blockHash: BLOCK, blockNumber: '0x64', gasUsed: '0x5208', transactionHash: HASHES[0] })
    expect(world.calls.filter((call) => call.fn === 'getTransactionReceipt')).toEqual(HASHES.map((hash) => ({ code: 'ETH_NET_0_1_READONLY', fn: 'getTransactionReceipt', args: [hash] })))
  })

  it('answers pending while the node cannot show a receipt, and refuses what only the node can say with the errors of a read', async () => {
    const pending = worldOf({ held: [...CONNECTED, SERIES], call: (code, fn, args, w) => fn === 'getTransactionReceipt' ? null : answers({ record: recordOf('done', [minedStep(0)]) })(code, fn, args, w) })
    expect(await status(pending, callsIdOf(SERIES_ID))).toMatchObject({ ok: true, result: { status: 100, receipts: [] } })
    const down = worldOf({ held: [...CONNECTED, SERIES], call: (code, fn, args, w) => { if (fn === 'getTransactionReceipt') throw fail('unavailable', 'x'); return answers({ record: recordOf('done', [minedStep(0)]) })(code, fn, args, w) } })
    expect(await status(down, callsIdOf(SERIES_ID))).toEqual(refused(4900))
  })

  it('answers 5730 with no call for an id the browser did not give and the site did not choose, and for a site that holds no series group', async () => {
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    for (const id of ['0x00', 'order-9', '0xzz', `0x${'ff'.repeat(40)}`]) expect(await status(world, id), id).toEqual(refused(5730))
    expect(world.calls).toEqual([])
    const without = worldOf({ held: CONNECTED, call: answers() })
    expect(await status(without, callsIdOf(SERIES_ID))).toEqual(refused(5730))
    expect(without.calls).toEqual([])
  })

  it('answers 5730 for a series the browser no longer knows or that is another site\'s, since seriesStatus answers null to anyone but its owner', async () => {
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await status(world, callsIdOf('another-series'))).toEqual(refused(5730))
    expect(world.calls.map((call) => call.fn)).toEqual(['seriesStatus'])
  })

  it('answers 5730 when the grant was taken away under the call', async () => {
    const world = worldOf({ held: [...CONNECTED, SERIES], call: (_code, fn) => { throw fail(fn === 'seriesStatus' ? 'denied' : 'revoked', 'x') } })
    expect(await status(world, callsIdOf(SERIES_ID))).toEqual(refused(5730))
  })

  it('answers 4100 when the reads of the connection were taken back, since a receipt is a read', async () => {
    const world = worldOf({ held: [row('ETH_0_1', 'addresses'), SERIES], call: answers({ record: recordOf('done', [minedStep(0)]) }) })
    expect(await status(world, callsIdOf(SERIES_ID))).toEqual(refused(4100))
  })
})

describe('wallet_showCallsStatus', () => {
  it('names the method and refuses it, 4200, for a batch it knows, and answers 5730 for one it does not', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, SERIES], call: answers() })
    expect(await handle(ORIGIN, { method: 'wallet_showCallsStatus', params: [callsIdOf(SERIES_ID)] }, world.tools)).toEqual(refused(4200))
    expect(await handle(ORIGIN, { method: 'wallet_showCallsStatus', params: [callsIdOf('x')] }, world.tools)).toEqual(refused(5730))
    expect(await handle(ORIGIN, { method: 'wallet_showCallsStatus', params: [] }, world.tools)).toEqual(refused(-32602))
  })
})
