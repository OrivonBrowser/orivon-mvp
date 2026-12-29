// The identifier of a contract copy: only a proven answer names one, and the whole read fits inside the wait of a confirmation.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrivonUse } from '../../../../../contracts/index.js'
import { isEvmcode } from '../../../../../trust/operation-subject.js'
import { codeId, COPY_READ_MS } from '../code-id.js'
import { codeShapeHash } from '../code-shape.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT } from '../code-walk.js'
import { evmcodeFor } from '../evmcode.js'

const COPY = '0x4C0A1b6f5d6a8E9bB2f2A57C7E5F0c9b3D5E1a77'
const SITE = 'https://shop.example'
const CLONE = hexToBytes('363d3d373d3d3d363d73' + '8e77da0dab32efcc1c75e0bd0e17680ebe0b1414' + '5af43d82803e903d91602b57fd5bf3')
const IMPLEMENTATION = 'faa23592aca10a6d8875b18ea86954e8eb6d8d72'
const SLOT_WORD = hexToBytes(IMPLEMENTATION.padStart(64, '0'))
const VECTOR = 'evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72'
const PLAIN = hexToBytes('6080604052348015600e575f5ffd5b50'.repeat(8))

interface Asked { readonly fn: string, readonly args: readonly unknown[], readonly code: string, readonly proof: string | undefined }
interface Answer { readonly value: unknown, readonly proven: boolean, readonly block?: number }
interface Answers { readonly getCode?: Answer | Error, readonly getStorageAt?: Answer | Error, readonly beacon?: Answer | Error }

/** A light client that answers each read as `answers` says, and keeps what it was asked. */
/** `getStorageAt` answers the implementation slot; the beacon slot reads as zero at the same block unless `beacon` says otherwise. */
function rig (answers: Answers, known: readonly string[] = ['ETH_NET_0_1_READONLY', 'SEPOLIA_NET_0_1_READONLY']) {
  const asked: Asked[] = []
  const use = (async (code: string, options?: { proof?: string }) => {
    if (!known.includes(code)) return null
    const read = (fn: string) => async (...args: unknown[]) => {
      asked.push({ fn, args, code, proof: options?.proof })
      const slot = answers.getStorageAt
      const zero: Answer | Error = slot === undefined || slot instanceof Error ? new Error('no answer') : { ...slot, value: new Uint8Array(32) }
      const answer = (fn === 'getStorageAt' && args[1] === ERC1967_BEACON_SLOT ? answers.beacon ?? zero : answers[fn as keyof Answers]) ?? new Error('no answer')
      if (answer instanceof Error) throw answer
      return answer
    }
    return { getCode: read('getCode'), getStorageAt: read('getStorageAt') }
  }) as unknown as OrivonUse
  return { asked, copyOf: async (subject: string) => await codeId({ use }, subject) }
}

const proven = (value: Uint8Array, block = 20_000_000): Answer => ({ value, proven: true, block })
const target = `caip10:eip155:1:${COPY.toLowerCase()}`

describe('the identifier of a contract copy, read through the light client', () => {
  it('writes the copy identifier from the proven code and the proven implementation slot', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(target)).toBe(VECTOR)
    expect(isEvmcode(VECTOR)).toBe(true)
  })

  it('hashes the code by its shape, so a clone with data appended names the same copy', async () => {
    const appended = Uint8Array.from([...CLONE, ...new Uint8Array(32).fill(0xab)])
    const { copyOf } = rig({ getCode: proven(appended), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(target)).toBe(VECTOR)
  })

  it('leaves the implementation out when the slot holds none', async () => {
    const { copyOf } = rig({ getCode: proven(PLAIN), getStorageAt: proven(new Uint8Array(32)) })
    const shape = codeShapeHash(PLAIN)!
    expect(await copyOf(target)).toBe(evmcodeFor(1, shape, new Uint8Array(32)))
    expect(bytesToHex(keccak_256(PLAIN))).toBe(bytesToHex(shape))
  })

  it('reads a slot answered without its leading zeros as the 32-byte word it is', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(hexToBytes(IMPLEMENTATION)) })
    expect(await copyOf(target)).toBe(VECTOR)
  })

  it('reads both slots at the block the code was read at, and the code at latest, asking for a proven answer only', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE, 0x1312d00), getStorageAt: proven(SLOT_WORD, 0x1312d00) })
    await copyOf(target)
    expect(asked.map((each) => each.fn)).toEqual(['getCode', 'getStorageAt', 'getStorageAt'])
    expect(asked[0]?.args).toEqual([COPY.toLowerCase(), 'latest'])
    expect(asked[1]?.args).toEqual([COPY.toLowerCase(), ERC1967_IMPLEMENTATION_SLOT, '0x1312d00'])
    expect(asked[2]?.args).toEqual([COPY.toLowerCase(), ERC1967_BEACON_SLOT, '0x1312d00'])
    expect(asked.map((each) => each.proof)).toEqual(['only', 'only', 'only'])
  })

  it('reads a test chain through its own code, and keeps the chain in the identifier', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(`caip10:eip155:11155111:${COPY.toLowerCase()}`)).toBe(VECTOR.replace('eip155:1:', 'eip155:11155111:'))
    expect(asked.every((each) => each.code === 'SEPOLIA_NET_0_1_READONLY')).toBe(true)
  })
})

describe('a read that names no copy', () => {
  it('is not proven when the light client did not check the code, and the slot is not asked', async () => {
    const { copyOf, asked } = rig({ getCode: { value: CLONE, proven: false, block: 1 }, getStorageAt: proven(SLOT_WORD, 1) })
    expect(await copyOf(target)).toBeNull()
    expect(asked.map((each) => each.fn)).toEqual(['getCode'])
  })

  it('is not proven when the light client did not check the slot', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: { value: SLOT_WORD, proven: false, block: 20_000_000 } })
    expect(await copyOf(target)).toBeNull()
  })

  it('names nothing when the code or the slot says no block, since the two cannot then be tied to one state', async () => {
    const { value } = proven(CLONE)
    expect(await rig({ getCode: { value, proven: true }, getStorageAt: proven(SLOT_WORD) }).copyOf(target)).toBeNull()
    expect(await rig({ getCode: proven(CLONE), getStorageAt: { value: SLOT_WORD, proven: true } }).copyOf(target)).toBeNull()
  })

  it('names nothing when the slot and the code were answered at different blocks', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE, 20_000_000), getStorageAt: proven(SLOT_WORD, 20_000_001) })
    expect(await copyOf(target)).toBeNull()
  })

  it('names nothing for a contract whose beacon slot is not zero, since its logic is another contract\'s', async () => {
    const beacon = proven(SLOT_WORD)
    expect(await rig({ getCode: proven(PLAIN), getStorageAt: proven(new Uint8Array(32)), beacon }).copyOf(target)).toBeNull()
  })

  it('names nothing when the beacon slot is unproven, unread or read at another block', async () => {
    const zero = new Uint8Array(32)
    for (const beacon of [{ value: zero, proven: false, block: 20_000_000 }, new Error('unavailable'), proven(zero, 20_000_001)]) {
      expect(await rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD), beacon }).copyOf(target)).toBeNull()
    }
  })

  it('names nothing when an answer is not bytes, or the node cannot answer, or no node is there', async () => {
    expect(await rig({ getCode: { value: '0x6080', proven: true, block: 1 }, getStorageAt: proven(SLOT_WORD, 1) }).copyOf(target)).toBeNull()
    expect(await rig({ getCode: new Error('the light client is not among the nodes'), getStorageAt: proven(SLOT_WORD) }).copyOf(target)).toBeNull()
    expect(await rig({ getCode: proven(CLONE), getStorageAt: new Error('unavailable') }).copyOf(target)).toBeNull()
    expect(await rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) }, []).copyOf(target)).toBeNull()
  })

  it('names nothing for a chain the browser is not asked about, or a subject that is no contract, and asks nothing', async () => {
    const { copyOf, asked } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    for (const subject of [`caip10:eip155:10:${COPY.toLowerCase()}`, 'bip122:000000000019d6689c085ae165831e93', `caip10:eip155:1:${COPY}`, VECTOR, '']) expect(await copyOf(subject)).toBeNull()
    expect(asked).toEqual([])
  })

  it('names nothing for an account without a contract, proven or not, and the slot is not asked', async () => {
    const { copyOf, asked } = rig({ getCode: proven(new Uint8Array(0)), getStorageAt: proven(SLOT_WORD) })
    expect(await copyOf(target)).toBeNull()
    expect(asked.map((each) => each.fn)).toEqual(['getCode'])
    expect(await rig({ getCode: { value: new Uint8Array(0), proven: false, block: 1 } }).copyOf(target)).toBeNull()
  })

  it.each([
    ['an upper byte set', `01${'00'.repeat(11)}${IMPLEMENTATION}`],
    ['a full word', 'ff'.repeat(32)],
    ['more than a word', '00'.repeat(33)]
  ])('names nothing when the slot holds %s', async (_why, hex) => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(hexToBytes(hex)) })
    expect(await copyOf(target)).toBeNull()
  })
})

describe('a read that does not finish', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const hanging = (answers: (fn: string) => Promise<unknown>) => (async () => ({ getCode: async () => await answers('getCode'), getStorageAt: async () => await answers('getStorageAt') })) as unknown as OrivonUse

  it('is over at the deadline, and does not throw', async () => {
    let done = false
    const read = codeId({ use: hanging(async () => await new Promise(() => undefined)) }, target).then((id) => { done = true; return id })
    await vi.advanceTimersByTimeAsync(COPY_READ_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await read).toBeNull()
  })

  it('spends one deadline on the code and the slot together', async () => {
    const use = hanging(async (fn) => {
      if (fn === 'getCode') { await new Promise((resolve) => setTimeout(resolve, 400)); return proven(CLONE) }
      return await new Promise(() => undefined)
    })
    const read = codeId({ use }, target)
    await vi.advanceTimersByTimeAsync(COPY_READ_MS)
    expect(await read).toBeNull()
  })

  it('ends with the call that asked, when that has less left or is no longer wanted', async () => {
    const use = hanging(async () => await new Promise(() => undefined))
    const soon = codeId({ use, deadlineAt: Date.now() + 30 }, target)
    await vi.advanceTimersByTimeAsync(30)
    expect(await soon).toBeNull()
    const controller = new AbortController()
    const given = codeId({ use, signal: controller.signal }, target)
    controller.abort()
    expect(await given).toBeNull()
  })

  it('stops its clock once it has answered', async () => {
    const { copyOf } = rig({ getCode: proven(CLONE), getStorageAt: proven(SLOT_WORD) })
    await copyOf(target)
    expect(vi.getTimerCount()).toBe(0)
  })
})
