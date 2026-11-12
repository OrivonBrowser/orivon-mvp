import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evmcodeFor, isEvmcode } from '../../../trust/operation-subject.js'
import { codeShapeHash } from '../../../wallet/eth/code-shape.js'
import { COPY_READ_MS, createCopyReader, IMPLEMENTATION_SLOT } from '../contract-copy-read.js'
import type { ProvenReader } from '../contract-copy-read.js'
import { OPERATION_WAIT_MS } from '../operation-score.js'

const COPY = '0x4C0A1b6f5d6a8E9bB2f2A57C7E5F0c9b3D5E1a77'
const SITE = 'https://shop.example'
const CLONE = hexToBytes('363d3d373d3d3d363d73' + '8e77da0dab32efcc1c75e0bd0e17680ebe0b1414' + '5af43d82803e903d91602b57fd5bf3')
const IMPLEMENTATION = 'faa23592aca10a6d8875b18ea86954e8eb6d8d72'
const SLOT_WORD = hexToBytes(IMPLEMENTATION.padStart(64, '0'))
const VECTOR = 'evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72'
const PLAIN = hexToBytes('6080604052348015600e575f5ffd5b50'.repeat(8))

interface Asked { readonly fn: string, readonly args: readonly unknown[], readonly options: Parameters<ProvenReader>[2] }
type Answer = Awaited<ReturnType<ProvenReader>>

/** A light client that answers each read as `answers` says, and keeps what it was asked. */
function rig (answers: Partial<Record<string, Answer | Error>>) {
  const asked: Asked[] = []
  const provenRead: ProvenReader = async (fn, args, options) => {
    asked.push({ fn, args, options })
    const answer = answers[fn] ?? new Error('no answer')
    if (answer instanceof Error) throw answer
    return answer
  }
  return { asked, copyOf: createCopyReader({ provenRead, caller: 'internal:wallet' }) }
}

const proven = (value: Uint8Array, block = 20_000_000): Answer => ({ value, proven: true, block })
const target = { chainId: 1, address: COPY }

describe('the identifier of a contract copy, read through the light client', () => {
  it('writes the copy identifier from the proven code and the proven implementation slot', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    const read = await copyOf(target, SITE)
    expect(read).toEqual({ kind: 'read', id: VECTOR })
    expect(isEvmcode(VECTOR)).toBe(true)
  })

  it('hashes the code by its shape, so a clone with data appended names the same copy', async () => {
    const appended = Uint8Array.from([...CLONE, ...new Uint8Array(32).fill(0xab)])
    const { copyOf } = rig({ getCode: proven(appended), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(target)).toEqual({ kind: 'read', id: VECTOR })
  })

  it('leaves the implementation out when the slot holds none', async () => {
    const { copyOf } = rig({ getCode: proven(PLAIN), getStorageAt: proven(new Uint8Array(32)) })
    const shape = codeShapeHash(PLAIN)!
    expect(await copyOf(target)).toEqual({ kind: 'read', id: evmcodeFor(1, shape, new Uint8Array(32)) })
    expect(bytesToHex(keccak_256(PLAIN))).toBe(bytesToHex(shape))
  })

  it('reads a slot answered without its leading zeros as the 32-byte word it is', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(hexToBytes(IMPLEMENTATION)) })
    expect(await copyOf(target)).toEqual({ kind: 'read', id: VECTOR })
  })

  it('reads the slot at the block the code was read at, and the code at latest', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE, 0x1312d00), getStorageAt: proven(SLOT_WORD, 0x1312d00) })
    await copyOf(target)
    expect(asked.map((each) => each.fn)).toEqual(['getCode', 'getStorageAt'])
    expect(asked[0]?.args).toEqual([COPY.toLowerCase(), 'latest'])
    expect(asked[1]?.args).toEqual([COPY.toLowerCase(), IMPLEMENTATION_SLOT, '0x1312d00'])
    expect(IMPLEMENTATION_SLOT).toBe('0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc')
  })

  it('reads as the wallet, on behalf of the site, so the site\'s own route carries the read', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    await copyOf(target, SITE)
    for (const each of asked) {
      expect(each.options).toMatchObject({ caller: 'internal:wallet', onBehalfOf: SITE })
      expect(each.options.network).toBeUndefined()
    }
  })

  it('names no site for a read nobody caused, and the network for a test chain', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    await copyOf({ chainId: 'eip155:11155111', address: COPY })
    for (const each of asked) {
      expect('onBehalfOf' in each.options).toBe(false)
      expect(each.options.network).toBe('sepolia')
    }
  })

  it('keeps the chain it was asked about in the identifier', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf({ chainId: 'eip155:11155111', address: COPY })).toEqual({ kind: 'read', id: VECTOR.replace('eip155:1:', 'eip155:11155111:') })
  })

  it('gives each read the time that is left of its deadline, which fits inside the confirmation\'s wait', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    await copyOf(target)
    for (const each of asked) expect(each.options.deadlineMs).toBeLessThanOrEqual(COPY_READ_MS)
    expect(COPY_READ_MS).toBeLessThan(OPERATION_WAIT_MS)
  })
})

describe('a read that names no copy', () => {
  const none = (why: string) => ({ kind: 'none', why })

  it('is not proven when the light client did not check the code, and the slot is not asked', async () => {
    const { copyOf, asked } = rig({ getCode: { value: CLONE, proven: false, block: 1 }, getStorageAt: proven(SLOT_WORD, 1) })
    expect(await copyOf(target)).toEqual(none('not-proven'))
    expect(asked.map((each) => each.fn)).toEqual(['getCode'])
  })

  it('is not proven when the light client did not check the slot', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: { value: SLOT_WORD, proven: false, block: 20_000_000 } })
    expect(await copyOf(target)).toEqual(none('not-proven'))
  })

  it('is not proven when the code or the slot says no block, since the two cannot then be tied to one state', async () => {
    const { value } = proven(CLONE)
    expect(await rig({ getCode: { value, proven: true }, getStorageAt: proven(SLOT_WORD) }).copyOf(target)).toEqual(none('not-proven'))
    expect(await rig({ getCode: proven(CLONE), getStorageAt: { value: SLOT_WORD, proven: true } }).copyOf(target)).toEqual(none('not-proven'))
  })

  it('is not proven when the slot and the code were answered at different blocks', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE, 20_000_000), getStorageAt: proven(SLOT_WORD, 20_000_001) })
    expect(await copyOf(target)).toEqual(none('not-proven'))
  })

  it('is not proven when an answer is not bytes, or the light client cannot answer', async () => {
    expect(await rig({ getCode: { value: '0x6080', proven: true, block: 1 }, getStorageAt: proven(SLOT_WORD, 1) }).copyOf(target)).toEqual(none('not-proven'))
    expect(await rig({ getCode: new Error('the light client is not among the nodes'), getStorageAt: proven(SLOT_WORD) }).copyOf(target)).toEqual(none('not-proven'))
    expect(await rig({ getCode: proven(CLONE), getStorageAt: new Error('unavailable') }).copyOf(target)).toEqual(none('not-proven'))
  })

  it('is not proven for a chain the light client is not asked about, and nothing is asked', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf({ chainId: 10, address: COPY })).toEqual(none('not-proven'))
    expect(await copyOf({ chainId: 'bip122:000000000019d6689c085ae165831e93', address: COPY })).toEqual(none('not-proven'))
    expect(asked).toEqual([])
  })

  it('is no code for an account without a contract, proven or not, and the slot is not asked', async () => {
    const { copyOf, asked } = rig({ getCode: proven(new Uint8Array(0)), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(target)).toEqual(none('no-code'))
    expect(asked.map((each) => each.fn)).toEqual(['getCode'])
    expect(await rig({ getCode: { value: new Uint8Array(0), proven: false, block: 1 } }).copyOf(target)).toEqual(none('not-proven'))
  })

  it.each([
    ['an upper byte set', `01${'00'.repeat(11)}${IMPLEMENTATION}`],
    ['a full word', 'ff'.repeat(32)]
  ])('is not an address when the slot holds %s', async (_why, hex) => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(hexToBytes(hex)) })
    expect(await copyOf(target)).toEqual(none('slot-not-address'))
  })

  it('is not an address when the slot answers more than a word', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(new Uint8Array(33)) })
    expect(await copyOf(target)).toEqual(none('slot-not-address'))
  })
})

describe('a read that does not finish', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('times out at the deadline, aborts the read it was waiting on and does not throw', async () => {
    let seen: AbortSignal | undefined
    const provenRead: ProvenReader = async (_fn, _args, options) => { seen = options.signal; return await new Promise<never>(() => undefined) }
    const read = createCopyReader({ provenRead, caller: 'internal:wallet' })(target)
    await vi.advanceTimersByTimeAsync(COPY_READ_MS - 1)
    expect(seen?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await read).toEqual({ kind: 'none', why: 'timeout' })
    expect(seen?.aborted).toBe(true)
  })

  it('times out when the slot is the read that hangs, with what is left of the deadline spent on the code', async () => {
    const left: number[] = []
    const provenRead: ProvenReader = async (fn, _args, options) => {
      left.push(options.deadlineMs)
      if (fn === 'getCode') { await new Promise((resolve) => setTimeout(resolve, 400)); return proven(CLONE) }
      return await new Promise<never>(() => undefined)
    }
    const read = createCopyReader({ provenRead, caller: 'internal:wallet' })(target)
    await vi.advanceTimersByTimeAsync(COPY_READ_MS)
    expect(await read).toEqual({ kind: 'none', why: 'timeout' })
    expect(left).toEqual([COPY_READ_MS, COPY_READ_MS - 400])
  })

  it('is a timeout, not an error, when the read rejects because the abort reached it', async () => {
    const provenRead: ProvenReader = async (_fn, _args, options) => await new Promise<never>((_resolve, reject) => { options.signal.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const read = createCopyReader({ provenRead, caller: 'internal:wallet', deadlineMs: 50 })(target)
    await vi.advanceTimersByTimeAsync(50)
    expect(await read).toEqual({ kind: 'none', why: 'timeout' })
  })

  it('stops its clock once it has answered', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    await copyOf(target)
    expect(vi.getTimerCount()).toBe(0)
  })
})
