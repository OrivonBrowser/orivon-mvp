// test:changed reads test/apps/integrations/node-pages/eth-chain/ test/apps/integrations/eth-crypto-fixture/
// The node page that holds a small mined chain (`test/apps/integrations/node-pages/eth-chain/`), run as a page runs it: the recovery of a sender from a signature against the library the
// browser uses, a transaction read from its signed bytes, the chain's nonces, blocks, receipts, holds, reverts and call table, and the answers the page gives as ETH_NET_0_1, held to the
// standard's vectors and to the shapes it declares.
import { readFileSync } from 'node:fs'
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { keccak256 } from 'viem'
import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'
import { ethChainPageFiles } from '../../../../test/apps/integrations/node-pages/eth-chain-site.mjs'
import { runConformance } from '../../../standards/conformance.js'
import { checkResult } from '../../../standards/call-shape.js'
import netModule from '../../../standards/official/eth-net-0-1.json'
import type { StandardModule } from '../../../standards/module-format.js'

const module = netModule as unknown as StandardModule
/** A key the test makes from a label, the same on every run: the hash of the label, which no wallet holds. */
const keyOf = (label: string): Uint8Array => keccak_256(new TextEncoder().encode(`eth-chain-page test key ${label}`))
const FIRST = privateKeyToAccount(`0x${bytesToHex(keyOf('first'))}`)
const SECOND = privateKeyToAccount(`0x${bytesToHex(keyOf('second'))}`)
const TARGET = '0x00000000000000000000000000000000000000c1'
const GATE = '0x00000000000000000000000000000000000000c2'
const STEP_ONE = '0x11111111'
const STEP_TWO = '0x22222222'
const STEP_THREE = '0x33333333'
const LETTERS = '0xabcdef01'
const HEAD = 256
const ONE_GWEI = 1_000_000_000n

type Provided = Record<string, (context: unknown, ...args: unknown[]) => unknown>

/** The page's scripts in the order its index loads them, run on a `window` that holds what the browser's host gives a page. */
function load (options: Record<string, unknown> = {}): { window: Record<string, unknown>, provided: Provided } {
  const files = ethChainPageFiles(options)
  let provided: Provided = {}
  const marked = (code: string) => (reason: string, words?: string) => Object.assign(new Error(words ?? reason), { code, reason })
  const window: Record<string, unknown> = {
    orivonIntegration: { provide: (_code: string, implementation: Provided) => { provided = implementation }, refusal: marked('invalid'), unavailable: marked('unavailable'), limit: marked('limit') }
  }
  for (const name of ['options.js', 'ethereum.js', 'secp256k1.js', 'chain.js', 'node.js']) new Function('window', files[name] as string)(window)
  return { window, provided }
}

interface Chain {
  head: () => number
  send: (bytes: Uint8Array) => { hash?: string, refused?: string }
  count: (address: string, tag: string) => number | undefined
  call: (to: string, data: string, tag: string) => { data?: string, revert?: string } | undefined
  setCall: (to: string, data: string, answer: string | { revert: string }) => void
  nonceOf: (address: string) => number
  receipt: (hash: string) => { block: number, status: number, gasUsed: bigint, effectiveGasPrice: bigint } | null
  block: (tag: string) => { number: number, transactions: string[] } | null
  setHold: (spec: boolean | { data?: string, nonce?: number, from?: string }) => void
  release: (count?: number) => Array<{ block: number, tx: { nonce: number } }>
  takeNonce: (nonce: number, from?: string) => { block: number }
  markReverts: (data: string) => void
  onMined: (data: string, calls: Array<{ to: string, data: string, answer: string }>) => void
  snapshot: () => { head: number, sent: Array<{ nonce: number, value: string, gas: string }>, mined: Array<{ block: number, status: number, gasUsed: string }>, pending: Array<{ nonce: number }>, sendCounts: Array<[string, number]>, nonces: Record<string, number>, calls: unknown[] }
}

function started (options: Record<string, unknown> = {}): Chain {
  const { window } = load()
  return (window['minedChain'] as { create: (given: Record<string, unknown>) => Chain }).create(options)
}

type Signer = typeof FIRST
const sign = async (account: Signer, nonce: number, data: Hex, extra: { maxFeePerGas?: bigint, maxPriorityFeePerGas?: bigint, gas?: bigint, chainId?: number } = {}): Promise<Uint8Array> =>
  hexToBytes((await account.signTransaction({ type: 'eip1559', chainId: 1, nonce, to: TARGET, data, gas: 60_000n, maxFeePerGas: 2n * ONE_GWEI, maxPriorityFeePerGas: ONE_GWEI, ...extra })).slice(2))
const sent = (chain: Chain, bytes: Uint8Array): string => {
  const taken = chain.send(bytes)
  expect(taken.refused, 'the chain takes the transaction').toBeUndefined()
  return taken.hash as string
}

describe('recovering a sender', () => {
  it('finds the public key of a signature for each recovery id the curve gives', () => {
    const { window } = load()
    const { recoverPublicKey } = window['fixtureSecp'] as { recoverPublicKey: (hash: Uint8Array, r: bigint, s: bigint, recovery: number) => Uint8Array | null }
    const seen = new Set<number>()
    for (let round = 0; round < 12; round += 1) {
      const key = keyOf(`recovery ${String(round)}`)
      const hash = keccak_256(Uint8Array.of(round, 7, 7))
      const signature = secp256k1.sign(hash, key)
      seen.add(signature.recovery)
      expect(bytesToHex(recoverPublicKey(hash, signature.r, signature.s, signature.recovery) as Uint8Array)).toBe(bytesToHex(secp256k1.getPublicKey(key, false)))
    }
    expect(seen.size, 'both parities were tried').toBe(2)
  })

  it('answers null for a signature that is none, and for a hash that is not 32 bytes', () => {
    const { window } = load()
    const { recoverPublicKey } = window['fixtureSecp'] as { recoverPublicKey: (hash: Uint8Array, r: bigint, s: bigint, recovery: number) => Uint8Array | null }
    const hash = keccak_256(Uint8Array.of(1))
    const signature = secp256k1.sign(hash, keyOf('none'))
    expect(recoverPublicKey(hash, 0n, signature.s, 0)).toBeNull()
    expect(recoverPublicKey(hash, signature.r, 0n, 0)).toBeNull()
    expect(recoverPublicKey(hash, signature.r, signature.s, 4)).toBeNull()
    expect(recoverPublicKey(hash.slice(1), signature.r, signature.s, 0)).toBeNull()
    expect(recoverPublicKey(hash, secp256k1.CURVE.n, signature.s, 0)).toBeNull()
  })
})

describe('reading a transaction', () => {
  const parse = (bytes: Uint8Array): Record<string, unknown> | null => (load().window['minedChain'] as { parseTransaction: (given: Uint8Array) => Record<string, unknown> | null }).parseTransaction(bytes)

  it('reads the sender, the fields and the hash of a legacy, an access list and a fee market transaction', async () => {
    const common = { chainId: 1, nonce: 9, to: TARGET, data: STEP_ONE, gas: 70_000n, value: 12n } as const
    const legacy = await FIRST.signTransaction({ type: 'legacy', ...common, gasPrice: 3n * ONE_GWEI })
    const listed = await FIRST.signTransaction({ type: 'eip2930', ...common, gasPrice: 3n * ONE_GWEI, accessList: [] })
    const market = await FIRST.signTransaction({ type: 'eip1559', ...common, maxFeePerGas: 3n * ONE_GWEI, maxPriorityFeePerGas: ONE_GWEI })
    for (const [raw, type] of [[legacy, 0], [listed, 1], [market, 2]] as const) {
      expect(parse(hexToBytes(raw.slice(2)))).toMatchObject({
        raw, hash: keccak256(raw), from: FIRST.address.toLowerCase(), nonce: 9, to: TARGET, data: STEP_ONE, value: 12n, chainId: 1, gas: 70_000n, maxFeePerGas: 3n * ONE_GWEI, type,
        maxPriorityFeePerGas: type === 2 ? ONE_GWEI : 3n * ONE_GWEI
      })
    }
  })

  it('reads another sender from a transaction whose data or signature was changed after it was signed', async () => {
    const whole = await sign(FIRST, 5, STEP_ONE)
    expect(parse(whole)).toMatchObject({ from: FIRST.address.toLowerCase() })
    const dataAt = Buffer.from(whole).indexOf(Buffer.from(hexToBytes(STEP_ONE.slice(2))))
    expect(dataAt, 'the data is in the signed bytes').toBeGreaterThan(0)
    const changedData = Uint8Array.from(whole)
    changedData[dataAt] = (changedData[dataAt] ?? 0) ^ 1
    const changedSignature = Uint8Array.from(whole)
    changedSignature[changedSignature.length - 1] = (changedSignature[changedSignature.length - 1] ?? 0) ^ 1
    for (const forged of [changedData, changedSignature]) expect(parse(forged)?.['from']).not.toBe(FIRST.address.toLowerCase())
  })

  it('reads a contract creation as a transaction to no address', async () => {
    const raw = await FIRST.signTransaction({ type: 'eip1559', chainId: 1, nonce: 0, data: '0x6001', gas: 90_000n, maxFeePerGas: ONE_GWEI, maxPriorityFeePerGas: ONE_GWEI })
    expect(parse(hexToBytes(raw.slice(2)))).toMatchObject({ to: '', data: '0x6001' })
  })

  it('answers null for bytes that are none of the three envelopes, and for one that was cut short', async () => {
    const whole = await sign(FIRST, 5, STEP_ONE)
    for (const bytes of [new Uint8Array(), Uint8Array.of(0), Uint8Array.of(3, 0xc0), whole.slice(0, -1), whole.slice(0, 20)]) expect(parse(bytes)).toBeNull()
  })
})

describe('the chain', () => {
  it('counts per sender from the first nonce, and a sent transaction moves only its sender', async () => {
    const chain = started()
    expect([chain.count(FIRST.address, 'latest'), chain.count(SECOND.address, 'latest')]).toEqual([5, 5])
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    sent(chain, await sign(FIRST, 6, STEP_TWO))
    sent(chain, await sign(SECOND, 5, STEP_ONE))
    expect([chain.count(FIRST.address, 'latest'), chain.count(SECOND.address, 'latest')]).toEqual([7, 6])
    expect(chain.nonceOf(FIRST.address)).toBe(7)
    expect(started({ firstNonce: 0 }).count(FIRST.address, 'latest')).toBe(0)
  })

  it('mines at once in a block of its own that rises with each transaction, and gives the receipt of the block', async () => {
    const chain = started()
    expect(chain.head()).toBe(HEAD)
    const hash = sent(chain, await sign(FIRST, 5, STEP_ONE))
    expect(chain.head()).toBe(HEAD + 1)
    expect(chain.receipt(hash)).toMatchObject({ block: HEAD + 1, status: 1, gasUsed: 21_000n + 16n * 4n, effectiveGasPrice: ONE_GWEI })
    expect(chain.block('latest')?.transactions).toEqual([hash])
    expect(chain.block('0x100')?.transactions).toEqual([])
    expect(chain.block('0x200')).toBeNull()
    expect(chain.receipt(`0x${'00'.repeat(32)}`)).toBeNull()
  })

  it('never charges more than the cap of a transaction, and never uses more gas than its limit', async () => {
    const chain = started({ gasPrice: '0x77359400' })
    const hash = sent(chain, await sign(FIRST, 5, STEP_ONE, { maxFeePerGas: ONE_GWEI, gas: 21_010n }))
    expect(chain.receipt(hash)).toMatchObject({ gasUsed: 21_010n, effectiveGasPrice: ONE_GWEI })
  })

  it('keeps a transaction that skips a nonce until the nonce before it is mined', async () => {
    const chain = started()
    sent(chain, await sign(FIRST, 6, STEP_TWO))
    expect(chain.count(FIRST.address, 'latest')).toBe(5)
    expect(chain.snapshot().pending.map((tx) => tx.nonce)).toEqual([6])
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    expect(chain.count(FIRST.address, 'latest')).toBe(7)
    expect(chain.snapshot().mined.map((each) => each.block)).toEqual([HEAD + 1, HEAD + 2])
  })

  it('holds the transactions a spec names out of every block until it releases them, and counts them only for the pending tag', async () => {
    const chain = started()
    chain.setHold({ data: STEP_TWO })
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    sent(chain, await sign(FIRST, 6, STEP_TWO))
    sent(chain, await sign(FIRST, 7, STEP_THREE))
    expect(chain.snapshot().mined).toHaveLength(1)
    expect(chain.count(FIRST.address, 'latest')).toBe(6)
    expect(chain.count(FIRST.address, 'pending')).toBe(8)
    chain.setHold(false)
    expect(chain.release(1).map((entry) => entry.tx.nonce)).toEqual([6, 7])
    expect(chain.count(FIRST.address, 'latest')).toBe(8)
    expect(chain.count(FIRST.address, '0x101')).toBe(6)
  })

  it('holds by nonce and by sender, all with true, and lets in the first held ones a count names', async () => {
    const chain = started()
    chain.setHold({ nonce: 6 })
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    sent(chain, await sign(FIRST, 6, STEP_TWO))
    sent(chain, await sign(SECOND, 5, STEP_ONE))
    expect(chain.snapshot().pending.map((tx) => tx.nonce)).toEqual([6])
    chain.setHold({ from: SECOND.address })
    sent(chain, await sign(SECOND, 6, STEP_TWO))
    expect(chain.snapshot().pending).toHaveLength(2)
    chain.setHold(true)
    sent(chain, await sign(FIRST, 7, STEP_THREE))
    expect(chain.snapshot().pending).toHaveLength(3)
    expect(chain.release(1)).toHaveLength(1)
    expect(chain.snapshot().pending).toHaveLength(2)
    expect(chain.release()).toHaveLength(2)
    expect(chain.snapshot().pending).toEqual([])
  })

  it('mines a transaction marked to revert with status 0, and runs nothing it had set up for it', async () => {
    const chain = started()
    chain.markReverts('0xABCDEF01')
    chain.onMined(LETTERS, [{ to: GATE, data: '0xaa', answer: '0x01' }])
    chain.onMined(STEP_TWO, [{ to: GATE, data: '0xbb', answer: '0x02' }])
    const reverted = sent(chain, await sign(FIRST, 5, LETTERS))
    sent(chain, await sign(FIRST, 6, STEP_TWO))
    expect(chain.receipt(reverted)?.status).toBe(0)
    expect(chain.call(GATE, '0xaa', 'latest')).toEqual({})
    expect(chain.call(GATE, '0xbb', 'latest')).toEqual({ data: '0x02' })
  })

  it('answers a call from the table as of the block asked, a revert as a revert, and nothing for a block after the head', async () => {
    const chain = started()
    chain.setCall(GATE, '0xaa', '0x01')
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    chain.setCall(GATE, '0xaa', { revert: '0x08c379a0' })
    expect(chain.call(GATE, '0xAA', `0x${(HEAD).toString(16)}`)).toEqual({ data: '0x01' })
    expect(chain.call(GATE, '0xaa', 'latest')).toEqual({ revert: '0x08c379a0' })
    expect(chain.call(GATE, '0xcc', 'latest')).toEqual({})
    expect(chain.call(GATE, '0xaa', '0x999')).toBeUndefined()
  })

  it('runs what a spec set up for a transaction in the block that holds it', async () => {
    const chain = started()
    chain.setCall(GATE, '0xaa', '0x01')
    chain.onMined(STEP_ONE, [{ to: GATE, data: '0xaa', answer: '0x00' }])
    const hash = sent(chain, await sign(FIRST, 5, STEP_ONE))
    const at = chain.receipt(hash)?.block as number
    expect(chain.call(GATE, '0xaa', `0x${(at - 1).toString(16)}`)).toEqual({ data: '0x01' })
    expect(chain.call(GATE, '0xaa', `0x${at.toString(16)}`)).toEqual({ data: '0x00' })
  })

  it('mines a transaction the wallet did not send at the sender\'s next nonce, and refuses another nonce', async () => {
    const chain = started()
    chain.count(FIRST.address, 'latest')
    expect(() => chain.takeNonce(6)).toThrow(/next nonce of .* is 5/)
    const taken = chain.takeNonce(5)
    expect(taken.block).toBe(HEAD + 1)
    expect(chain.nonceOf(FIRST.address)).toBe(6)
    expect(chain.snapshot().mined[0]).toMatchObject({ gasUsed: '0x5208', status: 1 })
    expect(() => started().takeNonce(5)).toThrow(/no address has asked/)
  })

  it('refuses, in a node\'s words, a transaction for another chain, a nonce used, one known, one underpriced and bytes that are none, and counts each hand-over', async () => {
    const chain = started({ chainId: 11_155_111 })
    expect(chain.send(await sign(FIRST, 5, STEP_ONE)).refused).toMatch(/^invalid chain id for signer: have 1 want 11155111/)
    const other = started()
    const first = await sign(FIRST, 5, STEP_ONE)
    sent(other, first)
    expect(other.send(await sign(FIRST, 5, STEP_TWO)).refused).toBe('nonce too low: next nonce 6, tx nonce 5')
    expect(other.send(first).refused).toBe('nonce too low: next nonce 6, tx nonce 5')
    other.setHold(true)
    const held = await sign(FIRST, 6, STEP_TWO)
    sent(other, held)
    expect(other.send(held).refused).toBe('already known')
    expect(other.send(await sign(FIRST, 6, STEP_THREE)).refused).toBe('replacement transaction underpriced')
    const bumped = await sign(FIRST, 6, STEP_THREE, { maxFeePerGas: 3n * ONE_GWEI, maxPriorityFeePerGas: 2n * ONE_GWEI })
    sent(other, bumped)
    expect(other.snapshot().sent).toHaveLength(3)
    expect(other.send(Uint8Array.of(0)).refused).toBe('invalid transaction')
    expect(new Map(other.snapshot().sendCounts).get(`0x${bytesToHex(first)}`)).toBe(2)
  })

  it('tells what a spec reads of it in values a message carries', async () => {
    const chain = started()
    chain.setHold(true)
    sent(chain, await sign(FIRST, 5, STEP_ONE))
    const snapshot = chain.snapshot()
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
    expect(snapshot).toMatchObject({ head: HEAD, sent: [{ nonce: 5, value: '0x0', gas: '0xea60' }], mined: [], pending: [{ nonce: 5 }], nonces: { [FIRST.address.toLowerCase()]: 5 } })
  })
})

describe('the page', () => {
  const provided = (options: Record<string, unknown> = {}): { run: (name: string, ...args: unknown[]) => Promise<unknown>, window: Record<string, unknown> } => {
    const { window, provided: functions } = load(options)
    return { window, run: async (name, ...args) => await (functions[name] as (...given: unknown[]) => unknown)({}, ...args) }
  }
  const control = (window: Record<string, unknown>, name: string, ...args: unknown[]): unknown => (window[name] as (...given: unknown[]) => unknown)(...args)

  it('passes every vector of the standard, the live ones too, which the install runs', async () => {
    const page = provided()
    const report = await runConformance(module, async (fn, args) => await page.run(fn, ...args), { includeLive: true })
    expect(report.failed).toEqual([])
    expect(report.ran).toBeGreaterThan(8)
  })

  it('answers each read in the shape the standard declares, for a mined transaction and for one that is held', async () => {
    const page = provided()
    const check = (fn: string, value: unknown): void => {
      const shape = checkResult(module.functions[fn] as never, value)
      expect(shape, `${fn} answers in its declared shape: ${JSON.stringify(shape)}`).toMatchObject({ ok: true })
    }
    const mined = await page.run('sendRawTransaction', await sign(FIRST, 5, STEP_ONE)) as string
    control(page.window, 'chainHold', true)
    const waiting = await page.run('sendRawTransaction', await sign(FIRST, 6, STEP_TWO)) as string
    for (const hash of [mined, waiting]) {
      for (const fn of ['getTransaction', 'getTransactionReceipt']) check(fn, await page.run(fn, hash))
    }
    expect(await page.run('getTransaction', waiting)).toMatchObject({ blockHash: null, blockNumber: null, from: FIRST.address.toLowerCase(), nonce: 6 })
    expect(await page.run('getTransaction', mined)).toMatchObject({ blockNumber: HEAD + 1, nonce: 5, gasPrice: '0x3b9aca00' })
    expect(await page.run('getTransactionReceipt', waiting)).toBeNull()
    expect(await page.run('getTransactionReceipt', mined)).toMatchObject({ status: 1, blockNumber: HEAD + 1, effectiveGasPrice: '0x3b9aca00' })
    for (const [fn, args] of [['getBlock', ['latest']], ['getBlock', ['0x100']], ['getBlock', ['0x999']], ['feeHistory', [1, 'latest']], ['estimateGas', [{ to: TARGET }]], ['gasPrice', []], ['maxPriorityFeePerGas', []], ['getBalance', [TARGET]], ['getCode', [TARGET]], ['getStorageAt', [TARGET, '0x0']], ['getTransactionCount', [FIRST.address]], ['getLogs', [{ fromBlock: '0x0', toBlock: '0x10' }]], ['call', [{ to: TARGET, data: new Uint8Array() }]]] as const) {
      check(fn, await page.run(fn, ...args))
    }
    expect(await page.run('estimateGas', { to: TARGET })).toBe(21_000)
    expect(await page.run('getTransactionCount', FIRST.address)).toBe(6)
    expect(await page.run('getTransactionCount', FIRST.address, 'pending')).toBe(7)
    expect(await page.run('getBlock', '0x999')).toBeNull()
    expect(await page.run('getBlock', (await page.run('getBlock', 'latest') as { hash: string }).hash)).toMatchObject({ number: HEAD + 1, transactions: [mined] })
  })

  it('refuses in the words of the chain: bytes that are no transaction as a declined call, a nonce used as the node says it', async () => {
    const page = provided()
    await expect(page.run('sendRawTransaction', Uint8Array.of(0))).rejects.toMatchObject({ code: 'invalid' })
    const first = await sign(FIRST, 5, STEP_ONE)
    await page.run('sendRawTransaction', first)
    await expect(page.run('sendRawTransaction', first)).rejects.toMatchObject({ code: 'invalid', message: 'nonce too low: next nonce 6, tx nonce 5' })
    await expect(page.run('getBalance', 'not an address')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.run('getLogs', { fromBlock: '0x0', toBlock: '0x1000' })).rejects.toMatchObject({ code: 'limit' })
    await expect(page.run('call', { to: TARGET }, '0x999')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(page.run('getProof', TARGET, [])).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is run by a spec through the functions it puts on the window: hold, release, set up a call, revert, take a nonce and read what happened', async () => {
    const page = provided({ firstNonce: 0, startBlock: 10 })
    control(page.window, 'chainHold', { data: STEP_ONE })
    control(page.window, 'chainReverts', STEP_TWO)
    control(page.window, 'chainOnMined', { data: STEP_THREE, calls: [{ to: GATE, data: '0xaa', answer: '0x07' }] })
    control(page.window, 'chainSetCall', { to: GATE, data: '0xbb', answer: { revert: '0x01' } })
    const held = await page.run('sendRawTransaction', await sign(FIRST, 0, STEP_ONE)) as string
    await page.run('sendRawTransaction', await sign(FIRST, 1, STEP_TWO))
    await page.run('sendRawTransaction', await sign(FIRST, 2, STEP_THREE))
    expect(await page.run('getTransactionReceipt', held)).toBeNull()
    expect(await page.run('call', { to: GATE, data: Uint8Array.of(0xbb) }, 'latest')).toMatchObject({ revert: Uint8Array.of(1) })
    expect(control(page.window, 'chainRelease', 1)).toMatchObject([{ block: 11, status: 1 }, { block: 12, status: 0 }, { block: 13, status: 1 }])
    expect(await page.run('call', { to: GATE, data: Uint8Array.of(0xaa), from: FIRST.address }, '0xd')).toMatchObject({ data: Uint8Array.of(7) })
    expect(control(page.window, 'chainTakeNonce', { nonce: 3, from: FIRST.address })).toMatchObject({ block: 14 })
    const read = control(page.window, 'chainSnapshot') as { head: number, sent: unknown[], mined: unknown[], calls: Array<{ to: string, data: string, from: string | null, block: string }> }
    expect([read.head, read.sent.length, read.mined.length]).toEqual([14, 3, 4])
    expect(read.calls).toEqual([
      { to: GATE, data: '0xbb', from: null, block: 'latest' },
      { to: GATE, data: '0xaa', from: FIRST.address, block: '0xd' }
    ])
  })

  it('serves the same scripts the page loads, and declares the node as the whole code', () => {
    const files = ethChainPageFiles({ chainId: 5 })
    expect(files['index.html']).toMatch(/options\.js.*ethereum\.js.*secp256k1\.js.*chain\.js.*node\.js/s)
    expect(files['ethereum.js']).toBe(readFileSync(new URL('../../../../test/apps/integrations/eth-crypto-fixture/files/ethereum.js', import.meta.url), 'utf8'))
    expect(files['options.js']).toBe('window.chainOptions = {"chainId":5}\n')
  })
})
