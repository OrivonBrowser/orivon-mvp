// The series chain over HTTP with real signed transactions: nonces per sender, mining at once or on release, the receipt a block
// carries, the call table and its effects, a foreign transaction at a nonce, and what a send that is repeated or outrun is answered.
import { afterEach, describe, expect, it } from 'vitest'
import { privateKeyToAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import { startSeriesChain } from '../series-chain-fixture.js'
import type { RunningSeriesChain, SeriesChainOptions } from '../series-chain-fixture.js'

const FIRST = privateKeyToAccount(`0x${'01'.repeat(32)}`)
const SECOND = privateKeyToAccount(`0x${'02'.repeat(32)}`)
const TARGET = '0x00000000000000000000000000000000000000c1'
const REGISTRAR = '0x00000000000000000000000000000000000000c2'
const STEP_ONE = '0x11111111'
const STEP_TWO = '0x22222222'
const STEP_THREE = '0x33333333'
const CHECK = '0xaaaaaaaa'
const HEAD = 256
const hex = (value: number | bigint): string => `0x${value.toString(16)}`

interface Wire { result?: unknown, error?: { code: number, message: string, data?: string } }

let chain: RunningSeriesChain | undefined
afterEach(async () => {
  await chain?.close()
  chain = undefined
})

async function start (options?: SeriesChainOptions): Promise<RunningSeriesChain> {
  chain = await startSeriesChain(options)
  return chain
}

async function wire (running: RunningSeriesChain, method: string, ...params: unknown[]): Promise<Wire> {
  const response = await fetch(running.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return await response.json() as Wire
}

async function ask (running: RunningSeriesChain, method: string, ...params: unknown[]): Promise<unknown> {
  const reply = await wire(running, method, ...params)
  expect(reply.error, `${method} failed`).toBeUndefined()
  return reply.result
}

async function sign (account: typeof FIRST, nonce: number, data: Hex, extra: { maxFeePerGas?: bigint, maxPriorityFeePerGas?: bigint, gas?: bigint } = {}): Promise<Hex> {
  return await account.signTransaction({ type: 'eip1559', chainId: 1, nonce, to: TARGET, data, gas: 60_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, ...extra })
}

const count = async (running: RunningSeriesChain, account: typeof FIRST, tag = 'latest'): Promise<unknown> => await ask(running, 'eth_getTransactionCount', account.address, tag)
const receipt = async (running: RunningSeriesChain, hash: string): Promise<Record<string, unknown> | null> => await ask(running, 'eth_getTransactionReceipt', hash) as Record<string, unknown> | null

describe('the endpoint', () => {
  it('listens on loopback and answers what the fixed chain answers for the methods it does not script', async () => {
    const running = await start()
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(await ask(running, 'eth_chainId')).toBe('0x1')
    expect(await ask(running, 'eth_estimateGas', { to: TARGET, data: STEP_ONE })).toBe('0x5208')
    expect((await wire(running, 'eth_noSuchMethod')).error?.code).toBe(-32601)
    expect(running.calls.map((call) => call.method)).toEqual(['eth_chainId', 'eth_estimateGas', 'eth_noSuchMethod'])
  })

  it('lets a spec answer a call first, and still records it', async () => {
    const running = await start({ handle: (call) => call.method === 'eth_estimateGas' ? { error: { code: 3, message: 'execution reverted' } } : undefined })
    expect((await wire(running, 'eth_estimateGas', { to: TARGET })).error?.message).toBe('execution reverted')
    expect(await ask(running, 'eth_getBalance', FIRST.address, 'latest')).toBe('0xde0b6b3a7640000')
    expect(running.calls).toHaveLength(2)
  })

  it('answers the chain id it was given, and refuses a transaction signed for another', async () => {
    const running = await start({ chainId: 11155111 })
    expect(await ask(running, 'eth_chainId')).toBe(hex(11155111))
    const reply = await wire(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    expect(reply.error?.message).toMatch(/invalid chain id/)
    expect(running.sent).toEqual([])
  })
})

describe('nonces', () => {
  it('counts per sender from the first nonce, and a sent transaction moves only its sender', async () => {
    const running = await start()
    expect(await count(running, FIRST)).toBe('0x5')
    expect(await count(running, SECOND)).toBe('0x5')
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    await ask(running, 'eth_sendRawTransaction', await sign(SECOND, 5, STEP_ONE))
    expect(await count(running, FIRST)).toBe('0x7')
    expect(await count(running, SECOND)).toBe('0x6')
    expect(running.nonceOf(FIRST.address)).toBe(7)
    expect(running.sent.map((tx) => [tx.from, tx.nonce, tx.to, tx.data])).toEqual([
      [FIRST.address.toLowerCase(), 5, TARGET, STEP_ONE],
      [FIRST.address.toLowerCase(), 6, TARGET, STEP_TWO],
      [SECOND.address.toLowerCase(), 5, TARGET, STEP_ONE]
    ])
  })

  it('starts from the nonce a spec names', async () => {
    const running = await start({ firstNonce: 0 })
    expect(await count(running, FIRST)).toBe('0x0')
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 0, STEP_ONE))
    expect(await count(running, FIRST)).toBe('0x1')
  })

  it('refuses a nonce already used as a node does, with the next nonce in the words', async () => {
    const running = await start()
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    const reply = await wire(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_TWO))
    expect(reply.error?.message).toBe('nonce too low: next nonce 6, tx nonce 5')
    expect(running.sent).toHaveLength(1)
  })

  it('keeps a transaction that skips a nonce until the nonce before it is mined', async () => {
    const running = await start()
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    expect(await count(running, FIRST)).toBe('0x5')
    expect(running.pending.map((tx) => tx.nonce)).toEqual([6])
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    expect(await count(running, FIRST)).toBe('0x7')
    expect(running.mined.map((each) => each.tx.nonce)).toEqual([5, 6])
  })

  it('counts a sent transaction that is not in a block only for the pending tag', async () => {
    const running = await start()
    running.hold = true
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    expect(await count(running, FIRST)).toBe('0x5')
    expect(await count(running, FIRST, 'pending')).toBe('0x7')
    running.release()
    expect(await count(running, FIRST)).toBe('0x7')
    expect(await count(running, FIRST, hex(HEAD + 1))).toBe('0x6')
  })
})

describe('mining', () => {
  it('mines a sent transaction at once, in a block of its own that rises with each one', async () => {
    const running = await start()
    expect(await ask(running, 'eth_blockNumber')).toBe(hex(HEAD))
    const first = await sign(FIRST, 5, STEP_ONE)
    const hash = await ask(running, 'eth_sendRawTransaction', first)
    expect(hash).toBe(running.sent[0]?.hash)
    expect(await ask(running, 'eth_blockNumber')).toBe(hex(HEAD + 1))
    const found = await receipt(running, hash as string)
    expect(found).toMatchObject({ transactionHash: hash, blockNumber: hex(HEAD + 1), status: '0x1', gasUsed: '0x5248', effectiveGasPrice: '0x3b9aca00', from: FIRST.address.toLowerCase(), to: TARGET })
    const next = await ask(running, 'eth_sendRawTransaction', await sign(SECOND, 5, STEP_TWO)) as string
    expect(running.head).toBe(HEAD + 2)
    expect(await receipt(running, hash as string)).toMatchObject({ blockNumber: hex(HEAD + 1) })
    expect(await receipt(running, next)).toMatchObject({ blockNumber: hex(HEAD + 2) })
    expect(running.mined.map((each) => each.block)).toEqual([HEAD + 1, HEAD + 2])
  })

  it('answers the block a receipt names, by number and by hash, with the transaction in it', async () => {
    const running = await start()
    const hash = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE)) as string
    const found = await receipt(running, hash)
    const byNumber = await ask(running, 'eth_getBlockByNumber', hex(HEAD + 1), false) as { hash: string, number: string, parentHash: string, transactions: string[] }
    expect(byNumber).toMatchObject({ number: hex(HEAD + 1), hash: found?.['blockHash'], transactions: [hash] })
    expect(await ask(running, 'eth_getBlockByHash', byNumber.hash, false)).toMatchObject({ number: hex(HEAD + 1), hash: byNumber.hash })
    const newest = await ask(running, 'eth_getBlockByNumber', 'latest', false) as { number: string }
    expect(newest.number).toBe(hex(HEAD + 1))
    expect(await ask(running, 'eth_getBlockByNumber', hex(HEAD + 2), false)).toBeNull()
    expect((await ask(running, 'eth_getBlockByNumber', hex(HEAD), false) as { hash: string }).hash).toBe(byNumber.parentHash)
  })

  it('knows a transaction by its hash once the node took it, in a block or not', async () => {
    const running = await start()
    running.hold = true
    const hash = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE)) as string
    expect(await ask(running, 'eth_getTransactionByHash', hash)).toMatchObject({ hash, blockNumber: null, nonce: '0x5', input: STEP_ONE, from: FIRST.address.toLowerCase() })
    expect(await receipt(running, hash)).toBeNull()
    running.release()
    expect(await ask(running, 'eth_getTransactionByHash', hash)).toMatchObject({ hash, blockNumber: hex(HEAD + 1) })
    expect(await ask(running, 'eth_getTransactionByHash', `0x${'ab'.repeat(32)}`)).toBeNull()
  })

  it('takes the fee the receipt shows from the price, never above the cap, and the gas from the data', async () => {
    const running = await start({ gasPrice: 5_000_000_000n })
    const cheap = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, '0x', { maxFeePerGas: 3_000_000_000n, gas: 21_000n })) as string
    expect(await receipt(running, cheap)).toMatchObject({ gasUsed: '0x5208', effectiveGasPrice: hex(3_000_000_000n) })
    const long = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, `0x${'ab'.repeat(100)}`, { maxFeePerGas: 9_000_000_000n, gas: 22_000n })) as string
    expect(await receipt(running, long)).toMatchObject({ gasUsed: hex(22_000n), effectiveGasPrice: hex(5_000_000_000n) })
  })
})

describe('hold and release', () => {
  it('takes a transaction and leaves it out of every block until release', async () => {
    const running = await start()
    running.hold = true
    const hash = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE)) as string
    expect(running.sent).toHaveLength(1)
    expect(running.pending.map((tx) => tx.hash)).toEqual([hash])
    expect(await receipt(running, hash)).toBeNull()
    expect(await ask(running, 'eth_blockNumber')).toBe(hex(HEAD))
    const released = running.release()
    expect(released.map((each) => each.tx.hash)).toEqual([hash])
    expect(running.pending).toEqual([])
    expect(await receipt(running, hash)).toMatchObject({ blockNumber: hex(HEAD + 1), status: '0x1' })
  })

  it('keeps holding what is sent after a release while hold is set, and releases one at a time', async () => {
    const running = await start()
    running.hold = true
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    expect(running.release(1).map((each) => each.tx.nonce)).toEqual([5])
    expect(running.pending.map((tx) => tx.nonce)).toEqual([6])
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 7, STEP_THREE))
    expect(running.pending.map((tx) => tx.nonce)).toEqual([6, 7])
    expect(running.release().map((each) => each.tx.nonce)).toEqual([6, 7])
    expect(running.mined.map((each) => each.block)).toEqual([HEAD + 1, HEAD + 2, HEAD + 3])
  })

  it('holds only what a predicate names, and mines the rest at once', async () => {
    const running = await start()
    running.hold = (tx) => tx.data === STEP_TWO
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    expect(running.mined.map((each) => each.tx.data)).toEqual([STEP_ONE])
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 7, STEP_THREE))
    expect(running.mined).toHaveLength(1)
    expect(running.pending.map((tx) => tx.nonce)).toEqual([6, 7])
    running.hold = false
    expect(running.release()).toHaveLength(2)
    expect(await count(running, FIRST)).toBe('0x8')
  })
})

describe('reverts', () => {
  it('mines data a spec marks as reverting with status 0, uses its nonce and cost, and runs none of its effects', async () => {
    const running = await start()
    running.reverts.add(STEP_TWO)
    let effects = 0
    running.onMined(STEP_TWO, () => { effects += 1 })
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    const hash = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO)) as string
    expect(await receipt(running, hash)).toMatchObject({ status: '0x0', blockNumber: hex(HEAD + 2), gasUsed: '0x5248', effectiveGasPrice: '0x3b9aca00' })
    expect(await count(running, FIRST)).toBe('0x7')
    expect(effects).toBe(0)
    expect(running.mined.map((each) => each.status)).toEqual([1, 0])
  })

  it('compares the data without regard to the case of its hex digits', async () => {
    const running = await start()
    running.reverts.add('0xABCDEF01')
    const hash = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, '0xabcdef01')) as string
    expect(await receipt(running, hash)).toMatchObject({ status: '0x0' })
  })
})

describe('the call table', () => {
  it('answers a call from the table by its to and data, whatever the sender, and the fixed chain otherwise', async () => {
    const running = await start()
    running.setCall(TARGET, CHECK, '0x01')
    expect(await ask(running, 'eth_call', { from: FIRST.address, to: TARGET, data: CHECK }, 'latest')).toBe('0x01')
    expect(await ask(running, 'eth_call', { from: SECOND.address, to: TARGET.toUpperCase().replace('0X', '0x'), data: CHECK }, 'latest')).toBe('0x01')
    expect(await ask(running, 'eth_call', { to: REGISTRAR, data: CHECK }, 'latest')).toBe('0x')
    expect(await ask(running, 'eth_call', { to: TARGET, data: '0xbbbbbbbb' }, 'latest')).toBe('0x')
  })

  it('answers a revert the way a node does, with the data a spec gave', async () => {
    const running = await start()
    running.setCall(TARGET, CHECK, { revert: '0x08c379a0' })
    expect((await wire(running, 'eth_call', { to: TARGET, data: CHECK }, 'latest')).error).toEqual({ code: 3, message: 'execution reverted', data: '0x08c379a0' })
  })

  it('changes an answer when a transaction with the data is mined, and only from that block', async () => {
    const running = await start()
    running.setCall(TARGET, CHECK, '0x01')
    running.onMined(STEP_ONE, (tx) => { running.setCall(TARGET, CHECK, tx.from) })
    running.hold = true
    const first = await sign(FIRST, 5, STEP_ONE)
    await ask(running, 'eth_sendRawTransaction', first)
    expect(await ask(running, 'eth_call', { to: TARGET, data: CHECK }, 'latest')).toBe('0x01')
    running.release()
    expect(await ask(running, 'eth_call', { to: TARGET, data: CHECK }, 'latest')).toBe(FIRST.address.toLowerCase())
    expect(await ask(running, 'eth_call', { to: TARGET, data: CHECK }, hex(HEAD + 1))).toBe(FIRST.address.toLowerCase())
    expect(await ask(running, 'eth_call', { to: TARGET, data: CHECK }, hex(HEAD))).toBe('0x01')
  })

  it('runs an effect once for each mined transaction with the data, in the order they were registered', async () => {
    const running = await start()
    const seen: string[] = []
    running.onMined(STEP_ONE, () => { seen.push('first') })
    running.onMined(STEP_ONE, (tx) => { seen.push(`second ${String(tx.nonce)}`) })
    running.onMined(STEP_TWO, () => { seen.push('other') })
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_ONE))
    expect(seen).toEqual(['first', 'second 5', 'first', 'second 6'])
  })

  it('refuses a block that does not exist yet, as a node does', async () => {
    const running = await start()
    expect((await wire(running, 'eth_call', { to: TARGET, data: CHECK }, hex(HEAD + 1))).error).toEqual({ code: -32000, message: 'header not found' })
    expect((await wire(running, 'eth_getTransactionCount', FIRST.address, hex(HEAD + 1))).error?.message).toBe('header not found')
    expect(await ask(running, 'eth_call', { to: TARGET, data: CHECK }, 'earliest')).toBe('0x')
  })
})

describe('a foreign transaction at a nonce', () => {
  it('mines one from the address that last asked for its count, in place of what was held at that nonce', async () => {
    const running = await start()
    await count(running, FIRST)
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    running.hold = true
    const outrun = await sign(FIRST, 6, STEP_TWO)
    const hash = await ask(running, 'eth_sendRawTransaction', outrun) as string
    const taken = running.takeNonce(6)
    expect(taken).toMatchObject({ foreign: true, status: 1, block: HEAD + 2 })
    expect(taken.tx.from).toBe(FIRST.address.toLowerCase())
    expect(await count(running, FIRST)).toBe('0x7')
    expect(await receipt(running, hash)).toBeNull()
    expect(await ask(running, 'eth_getTransactionByHash', hash)).toBeNull()
    expect(await receipt(running, taken.tx.hash)).toMatchObject({ status: '0x1', blockNumber: hex(HEAD + 2) })
    expect(running.pending).toEqual([])
    expect(running.sent.map((tx) => tx.nonce)).toEqual([5, 6])
    expect((await wire(running, 'eth_sendRawTransaction', outrun)).error?.message).toBe('nonce too low: next nonce 7, tx nonce 6')
  })

  it('takes the nonce of the address a spec names, and only its next one', async () => {
    const running = await start()
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE))
    expect(() => running.takeNonce(5, FIRST.address)).toThrow(/next nonce of .* is 6/)
    expect(() => running.takeNonce(8, FIRST.address)).toThrow(/next nonce of .* is 6/)
    expect(running.takeNonce(5, SECOND.address).tx.from).toBe(SECOND.address.toLowerCase())
    expect(running.takeNonce(6, FIRST.address).tx.nonce).toBe(6)
    expect(running.nonceOf(SECOND.address)).toBe(6)
  })

  it('asks for an address when none has been seen', async () => {
    const running = await start()
    expect(() => running.takeNonce(5)).toThrow(/pass `from`/)
  })

  it('lets what is held behind the taken nonce go on, unless it is held too', async () => {
    const running = await start()
    await count(running, FIRST)
    running.hold = (tx) => tx.nonce === 7
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 6, STEP_TWO))
    await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 7, STEP_THREE))
    expect(running.mined).toEqual([])
    running.takeNonce(5)
    expect(running.mined.map((each) => each.tx.nonce)).toEqual([5, 6])
    expect(running.pending.map((tx) => tx.nonce)).toEqual([7])
  })
})

describe('sends that repeat or are outrun', () => {
  it('counts every send of one raw transaction, takes it once, and says why it refuses the repeat', async () => {
    const running = await start()
    const raw = await sign(FIRST, 5, STEP_ONE)
    await ask(running, 'eth_sendRawTransaction', raw)
    expect((await wire(running, 'eth_sendRawTransaction', raw)).error?.message).toBe('nonce too low: next nonce 6, tx nonce 5')
    expect(running.sendCounts.get(raw)).toBe(2)
    expect(running.sent).toHaveLength(1)
    expect(running.mined).toHaveLength(1)
    const held = await sign(FIRST, 6, STEP_TWO)
    running.hold = true
    await ask(running, 'eth_sendRawTransaction', held)
    expect((await wire(running, 'eth_sendRawTransaction', held)).error?.message).toBe('already known')
    expect(running.sendCounts.get(held)).toBe(2)
    expect([...running.sendCounts.keys()]).toEqual([raw, held])
  })

  it('counts a send that is refused for its bytes', async () => {
    const running = await start()
    expect((await wire(running, 'eth_sendRawTransaction', '0x02ee01')).error?.message).toBe('invalid transaction')
    expect(running.sendCounts.get('0x02ee01')).toBe(1)
    expect(running.sent).toEqual([])
  })

  it('replaces a held transaction by one at the same nonce that pays a tenth more, and refuses one that does not', async () => {
    const running = await start()
    running.hold = true
    const old = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_ONE)) as string
    const same = await wire(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_TWO))
    expect(same.error?.message).toBe('replacement transaction underpriced')
    const tip = await wire(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_TWO, { maxFeePerGas: 3_000_000_000n }))
    expect(tip.error?.message).toBe('replacement transaction underpriced')
    const raised = await ask(running, 'eth_sendRawTransaction', await sign(FIRST, 5, STEP_TWO, { maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_100_000_000n })) as string
    expect(raised).not.toBe(old)
    expect(running.pending.map((tx) => tx.hash)).toEqual([raised])
    expect(await ask(running, 'eth_getTransactionByHash', old)).toBeNull()
    running.release()
    expect(await receipt(running, old)).toBeNull()
    expect(await receipt(running, raised)).toMatchObject({ status: '0x1' })
    expect(running.sent).toHaveLength(2)
  })
})
