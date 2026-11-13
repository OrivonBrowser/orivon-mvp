import { describe, expect, it } from 'vitest'
import type { OrivonUse } from '../../contracts/index.js'
import { ChainError } from '../../protocols/web3/chain.js'
import { MAIN, bytesAnswer, manualContract, reasonRevert } from '../../protocols/web3/tests/synthetic.test-helpers.js'
import { chainFailure, chainOver } from '../chain.js'
import { fakeEthereum } from './fake-ethereum.js'

const reason = async (work: Promise<unknown>): Promise<string> => await work.then(() => 'answered', (error: unknown) => error instanceof ChainError ? error.reason : 'other')

/** A `use` whose handle answers each function with `reads`. */
const handing = (reads: Record<string, () => unknown>): OrivonUse => (async () => await Promise.resolve({ code: 'ETH_NET_0_1_READONLY', ...Object.fromEntries(Object.entries(reads).map(([name, answer]) => [name, async () => await Promise.resolve(answer())])) })) as unknown as OrivonUse

const ASK = { to: MAIN, data: new Uint8Array(0), block: 1 }

describe('the chain a call reads through', () => {
  it('asks for the code once, at the first read', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: manualContract({}) } })
    const chain = chainOver({ use: ethereum.use })
    expect(ethereum.codes).toEqual([])
    await chain.getCode({ address: MAIN, block: 5 })
    await chain.getCode({ address: MAIN, block: 5 })
    expect(ethereum.codes).toEqual(['ETH_NET_0_1_READONLY'])
  })

  it('writes a block as the hexadecimal quantity the standard takes', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: manualContract({ '/': 'x' }) } })
    await chainOver({ use: ethereum.use }).getCode({ address: MAIN, block: 255 })
    expect(ethereum.seen[0]?.args).toEqual([MAIN, '0xff'])
  })

  it('reads a call as data or a revert, and the data of a lookup it was told not to follow as a revert', async () => {
    const data = await chainOver({ use: fakeEthereum({ contracts: { [MAIN]: () => bytesAnswer('ok') } }).use }).call(ASK)
    expect('data' in data).toBe(true)
    const reverted = await chainOver({ use: fakeEthereum({ contracts: { [MAIN]: () => reasonRevert('no') } }).use }).call(ASK)
    expect('revert' in reverted).toBe(true)
    const lookup = Uint8Array.of(0x55, 0x6f, 0x18, 0x30, 1)
    const followed = await chainOver({ use: handing({ call: () => ({ data: null, revert: null, offchainLookup: lookup }) }) }).call(ASK)
    expect(followed).toEqual({ revert: lookup })
  })

  it('says unavailable with no handle, and maps a refused call to the reason it names', async () => {
    expect(await reason(chainOver({ use: fakeEthereum({ noNode: true }).use }).block())).toBe('unavailable')
    expect(chainFailure(Object.assign(new Error('x'), { code: 'timeout' })).reason).toBe('timeout')
    expect(chainFailure(Object.assign(new Error('x'), { code: 'limit' })).reason).toBe('limit')
    expect(chainFailure(Object.assign(new Error('x'), { code: 'invalid' })).reason).toBe('invalid')
    expect(chainFailure(Object.assign(new Error('x'), { code: 'denied' })).reason).toBe('unavailable')
    expect(chainFailure(new Error('plain')).reason).toBe('unavailable')
  })

  it('says badAnswer for an answer that is not one of the shapes the standard gives', async () => {
    expect(await reason(chainOver({ use: handing({ call: () => ({ data: null, revert: null, offchainLookup: null }) }) }).call(ASK))).toBe('badAnswer')
    expect(await reason(chainOver({ use: handing({ call: () => null }) }).call(ASK))).toBe('badAnswer')
    expect(await reason(chainOver({ use: handing({ getCode: () => '0x' }) }).getCode({ address: MAIN, block: 1 }))).toBe('badAnswer')
    expect(await reason(chainOver({ use: handing({ getBlock: () => null, blockNumber: () => '1' }) }).block())).toBe('badAnswer')
  })

  it('does not let a timeout of the safe block pass for a node with no such block', async () => {
    const timed = handing({ getBlock: () => { throw Object.assign(new Error('late'), { code: 'timeout' }) }, blockNumber: () => 9 })
    expect(await reason(chainOver({ use: timed }).block())).toBe('timeout')
  })

  it('sends nothing for a read whose call was withdrawn, before the code is asked for or while it is', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: manualContract({}) } })
    const gone = new AbortController()
    gone.abort()
    const early = chainOver({ use: ethereum.use })
    expect(await reason(early.call({ ...ASK, signal: gone.signal }))).toBe('unavailable')
    expect(await reason(early.getCode({ address: MAIN, block: 1, signal: gone.signal }))).toBe('unavailable')
    expect(await reason(early.block({ signal: gone.signal }))).toBe('unavailable')
    expect(ethereum.codes).toEqual([])
    expect(ethereum.seen).toEqual([])

    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { open = resolve })
    const slow: OrivonUse = (async (code: string) => { await gate; return await (ethereum.use as unknown as (given: string) => Promise<unknown>)(code) }) as unknown as OrivonUse
    const left = new AbortController()
    const waiting = reason(chainOver({ use: slow }).call({ ...ASK, signal: left.signal }))
    left.abort()
    open()
    expect(await waiting).toBe('unavailable')
    expect(ethereum.seen).toEqual([])
  })
})
