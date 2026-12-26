import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NameCallContract, NameCallFunction, NameCallRead } from '../../../../../contracts/index.js'
import { selectorOf } from '../../../../coin-lib/eth/abi-read.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT, checkCode, dispatches, hasDelegation } from '../code-walk.js'
import type { ChainReads } from '../code-walk.js'

const VECTORS = JSON.parse(readFileSync(join(import.meta.dirname, 'code-vectors.json'), 'utf8')) as Record<'plainOld' | 'plainTrailer' | 'proxy' | 'implementation', string>
const bytes = (...parts: string[]): Uint8Array => Uint8Array.from(Buffer.from(parts.join('').replace(/\s/g, ''), 'hex'))
const recorded = (name: keyof typeof VECTORS): Uint8Array => bytes(VECTORS[name])
const hashOf = (code: Uint8Array): string => `0x${bytesToHex(keccak_256(code))}`
const ZERO_WORD = `0x${'00'.repeat(32)}`
const wordOf = (address: string): string => `0x${'00'.repeat(12)}${address.slice(2)}`

/** What Solidity appends: a CBOR map with an IPFS hash and the compiler version, then its own length in two bytes. */
function trailer (hash34: string): string {
  const cbor = `a2 64 69706673 5822 ${hash34} 64 736f6c63 43 000812`.replace(/\s/g, '')
  return cbor + (cbor.length / 2).toString(16).padStart(4, '0')
}
/** A small seeded generator, so a failure repeats. */
function generator (seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff
    return state >> 8
  }
}
const FILLER = '01'.repeat(34)
const REVERT_END = '6000 6000 fd'

describe('the walk over code', () => {
  it('finds DELEGATECALL and CALLCODE where they are instructions', () => {
    expect(hasDelegation(bytes('5a f4 00'))).toBe(true)
    expect(hasDelegation(bytes('5a f2 00'))).toBe(true)
    expect(hasDelegation(bytes('f4'))).toBe(true)
    expect(hasDelegation(bytes('6000 6000 f4'))).toBe(true)
  })

  it('does not find them in the data of a PUSH, however many bytes it takes', () => {
    expect(hasDelegation(bytes('61 f4f2 00'))).toBe(false)
    expect(hasDelegation(bytes('60 f4'))).toBe(false)
    expect(hasDelegation(bytes(`7f ${'f4'.repeat(32)} 00`))).toBe(false)
    expect(hasDelegation(bytes(`7f ${'f4'.repeat(32)} f4`))).toBe(true)
    expect(hasDelegation(bytes(`73 ${'f2'.repeat(20)} 5a`))).toBe(false)
  })

  it('reads a PUSH that runs past the end as data, never as a throw', () => {
    expect(hasDelegation(bytes('7f f4 f4'))).toBe(false)
    expect(hasDelegation(bytes('61 f4'))).toBe(false)
    expect(hasDelegation(new Uint8Array())).toBe(false)
  })

  it('says a plain contract holds none, and a proxy and its implementation do', () => {
    expect(hasDelegation(recorded('plainOld'))).toBe(false)
    expect(hasDelegation(recorded('plainTrailer'))).toBe(false)
    expect(hasDelegation(recorded('proxy'))).toBe(true)
    expect(hasDelegation(recorded('implementation'))).toBe(true)
  })

  it('finds what a reference over every instruction finds, over random code that never ends execution', () => {
    const next = generator(7)
    const reference = (code: Uint8Array): boolean => {
      for (let at = 0; at < code.length; at += 1 + ((code[at] as number) >= 0x60 && (code[at] as number) <= 0x7f ? (code[at] as number) - 0x5f : 0)) {
        if (code[at] === 0xf4 || code[at] === 0xf2) return true
      }
      return false
    }
    let hits = 0
    for (let round = 0; round < 600; round++) {
      const code = Uint8Array.from({ length: next() % 120 }, () => [0x5a, 0x60, 0x61, 0x7f, 0xf4, 0xf2, 0x5b, 0x01][next() % 8] as number)
      if (reference(code)) hits += 1
      expect(hasDelegation(code), bytesToHex(code)).toBe(reference(code))
    }
    expect(hits).toBeGreaterThan(50)
  })

  it('agrees with a search of the blocks a jump or a fall-through can enter, over random code that ends execution', () => {
    const next = generator(11)
    const POOL = [0x5a, 0x60, 0x61, 0x7f, 0xf4, 0xf2, 0x5b, 0x01, 0x00, 0x56, 0x57, 0xfd, 0xfe, 0xf3, 0xff]
    const ENDS = new Set([0x00, 0x56, 0xf3, 0xfd, 0xfe, 0xff])
    const size = (op: number): number => op >= 0x60 && op <= 0x7f ? op - 0x5f : 0
    /** Every block entered at the start or at a jump destination, each followed to the instruction that ends it, searched for a delegation. */
    const reference = (code: Uint8Array): boolean => {
      const starts = [0]
      for (let at = 0; at < code.length; at += 1 + size(code[at] as number)) if (code[at] === 0x5b) starts.push(at)
      const boundaries = new Set<number>()
      for (let at = 0; at < code.length; at += 1 + size(code[at] as number)) boundaries.add(at)
      return starts.some((start) => {
        for (let at = start; at < code.length && boundaries.has(at); at += 1 + size(code[at] as number)) {
          if (code[at] === 0xf4 || code[at] === 0xf2) return true
          if (ENDS.has(code[at] as number)) return false
        }
        return false
      })
    }
    let delegating = 0
    let skipped = 0
    for (let round = 0; round < 1500; round++) {
      const code = Uint8Array.from({ length: next() % 90 }, () => POOL[next() % POOL.length] as number)
      const expected = reference(code)
      if (expected) delegating += 1
      else if (Array.from(code).some((op) => op === 0xf4 || op === 0xf2)) skipped += 1
      expect(hasDelegation(code), bytesToHex(code)).toBe(expected)
    }
    expect(delegating).toBeGreaterThan(100)
    expect(skipped).toBeGreaterThan(50)
  })
})

describe('code nothing can run, the metadata trailer among it', () => {
  it('is skipped when it follows an instruction that ends execution and holds no JUMPDEST', () => {
    expect(hasDelegation(bytes(REVERT_END, 'fe', trailer(`f4${'01'.repeat(33)}`)))).toBe(false)
    expect(hasDelegation(bytes(REVERT_END, trailer(`f2${'01'.repeat(33)}`)))).toBe(false)
    expect(hasDelegation(bytes(REVERT_END, 'fe', trailer(FILLER)))).toBe(false)
  })

  it('is skipped for any bytes there, whether or not they are the map Solidity writes', () => {
    const real = trailer(`f4${'01'.repeat(33)}`)
    for (const code of [real.replace('69706673', '69706674'), real.replace('a2', 'a3'), real.slice(0, -4) + '0000', `f4f4f4${'00'.repeat(8)}`]) {
      expect(hasDelegation(bytes(REVERT_END, code)), code).toBe(false)
    }
  })

  it('is code when the instruction before it falls through into it', () => {
    expect(hasDelegation(bytes('6000 50', trailer(`f4${'01'.repeat(33)}`)))).toBe(true)
    expect(hasDelegation(bytes('6000 57', trailer(`f4${'01'.repeat(33)}`)))).toBe(true)
  })

  it('is code from a JUMPDEST in it, because the contract can jump there', () => {
    expect(hasDelegation(bytes('6008 56 fe', trailer(`5bf4${'01'.repeat(32)}`)))).toBe(true)
    expect(hasDelegation(bytes(REVERT_END, trailer(`5b${'01'.repeat(33)}`)))).toBe(false)
    expect(hasDelegation(bytes(REVERT_END, trailer(`5b 5a f4 ${'01'.repeat(31)}`)))).toBe(true)
  })

  it('is lined up as the machine lines it up, so a PUSH before it takes its first bytes as data', () => {
    expect(hasDelegation(bytes(REVERT_END, '61', trailer(`${'01'.repeat(5)}f4${'01'.repeat(28)}`)))).toBe(false)
    expect(hasDelegation(bytes(REVERT_END, '61', trailer(`${'01'.repeat(5)}5bf4${'01'.repeat(27)}`)))).toBe(true)
    expect(hasDelegation(bytes(REVERT_END, '61', trailer(`${'01'.repeat(4)}5bf4${'01'.repeat(28)}`)))).toBe(false)
  })

  it('is not the end of anything when the code is only that: the whole of it runs from the start', () => {
    expect(hasDelegation(bytes('5a f4 ffff'))).toBe(true)
    expect(hasDelegation(bytes('5a f4 0000'))).toBe(true)
    expect(hasDelegation(bytes('f4 0001'))).toBe(true)
  })

  it('is skipped in the layouts Solidity writes, with the IPFS hash, the Swarm hash and the compiler version', () => {
    const swarm = `a2 65 627a7a7231 5820 f4${'01'.repeat(31)} 64 736f6c63 43 000812`.replace(/\s/g, '')
    const experimental = `a3 64 69706673 5822 f4${'01'.repeat(33)} 6c 6578706572696d656e74616c f5 64 736f6c63 43 000812`.replace(/\s/g, '')
    const withLength = (cbor: string): string => cbor + (cbor.length / 2).toString(16).padStart(4, '0')
    expect(hasDelegation(bytes(REVERT_END, 'fe', withLength(swarm)))).toBe(false)
    expect(hasDelegation(bytes(REVERT_END, 'fe', withLength(experimental)))).toBe(false)
  })

  it('keeps a selector written in the trailer, or after the code, from counting as dispatched', () => {
    expect(dispatches(recorded('implementation'), '0x43000812')).toBe(false)
    expect(dispatches(recorded('plainTrailer'), '0x43000804')).toBe(false)
    expect(dispatches(bytes('5a 63 43000812 14'), '0x43000812')).toBe(true)
    expect(dispatches(bytes(REVERT_END, 'fe 63 43000812 14'), '0x43000812')).toBe(false)
    expect(dispatches(bytes(REVERT_END, 'fe 5b 63 43000812 14'), '0x43000812')).toBe(true)
  })
})

describe('the selectors a contract dispatches on', () => {
  it('finds a selector as the operand of a PUSH4', () => {
    expect(dispatches(bytes('80 63 aabbccdd 14 61 0010 57'), '0xaabbccdd')).toBe(true)
    expect(dispatches(bytes('80 63 aabbccdd 14'), '0xAABBCCDD')).toBe(true)
  })

  it('does not find it elsewhere: bare bytes, the data of another PUSH, or a PUSH4 cut short', () => {
    expect(dispatches(bytes('aa bb cc dd'), '0xaabbccdd')).toBe(false)
    expect(dispatches(bytes('64 aabbccdd 00 14'), '0xaabbccdd')).toBe(false)
    expect(dispatches(bytes(`7f 00 63 aabbccdd ${'00'.repeat(26)} 14`), '0xaabbccdd')).toBe(false)
    expect(dispatches(bytes('63 aabbcc'), '0xaabbccdd')).toBe(false)
    expect(dispatches(bytes('62 aabbcc'), '0xaabbccdd')).toBe(false)
  })

  it('does not take what is not a selector', () => {
    for (const text of ['', '0x', 'aabbccdd', 'zzaabbccdd', '0Xaabbccdd', '0xaabbcc', '0xaabbccddee', '0xzzzzzzzz', ' 0xaabbccdd', '0xaabbccdd ']) expect(dispatches(bytes('63 aabbccdd'), text), text).toBe(false)
  })

  it('finds the selectors of the recorded contracts and not an unrelated one', () => {
    expect(dispatches(recorded('plainOld'), selectorOf('owner(bytes32)'))).toBe(true)
    expect(dispatches(recorded('plainOld'), selectorOf('addr(bytes32)'))).toBe(true)
    expect(dispatches(recorded('plainTrailer'), selectorOf('balanceOf(address)'))).toBe(true)
    expect(dispatches(recorded('plainTrailer'), selectorOf('ownerOf(uint256)'))).toBe(true)
    expect(dispatches(recorded('implementation'), selectorOf('proxiableUUID()'))).toBe(true)
    expect(dispatches(recorded('plainTrailer'), selectorOf('proxiableUUID()'))).toBe(false)
    expect(dispatches(recorded('plainOld'), '0x12345678')).toBe(false)
  })
})

const signed = (signature: string): NameCallFunction => ({ signature, shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }] })
const readOf = (signature: string): NameCallRead => ({ signature, args: ['name'], returns: 'address' })

/** A contract that dispatches on two selectors and nothing else. */
const DISPATCHER = bytes(`5b 80 63 ${selectorOf('claim(bytes32)').slice(2)} 14 61 0010 57 80 63 ${selectorOf('holderOf(bytes32)').slice(2)} 14 61 0020 57 6000 6000 fd`)
const ADDRESS = `0x${'11'.repeat(20)}`
const IMPLEMENTATION = `0x${'33'.repeat(20)}`

function plainEntry (code: Uint8Array, over: Partial<NameCallContract> = {}): NameCallContract {
  return { chainId: 1, address: ADDRESS, codeHash: hashOf(code), namespace: '.demo', functions: [{ ...signed('claim(bytes32)'), now: readOf('holderOf(bytes32)') }], ...over }
}
const plainReads = (code: Uint8Array, over: Partial<ChainReads> = {}): ChainReads => ({ code, implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD, ...over })

describe('the slots of an ERC-1967 proxy', () => {
  it('are the standard ones: the keccak-256 of the name, less one', () => {
    for (const [name, slot] of [['eip1967.proxy.implementation', ERC1967_IMPLEMENTATION_SLOT], ['eip1967.proxy.beacon', ERC1967_BEACON_SLOT]] as const) {
      expect(BigInt(`0x${bytesToHex(keccak_256(utf8ToBytes(name)))}`) - 1n).toBe(BigInt(slot))
    }
  })

  it('know the hash of no code', () => {
    expect(hashOf(new Uint8Array())).toBe('0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
  })
})

describe('the code of a plain contract', () => {
  it('matches when the hash, both slots and the selectors do', () => {
    expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER))).toBe('match')
  })

  it('does not match when the code is another code', () => {
    const other = Uint8Array.from([...DISPATCHER, 0])
    expect(checkCode(plainEntry(DISPATCHER), plainReads(other))).toBe('mismatch: code-hash')
    expect(checkCode(plainEntry(DISPATCHER), plainReads(new Uint8Array()))).toBe('mismatch: code-hash')
  })

  it('matches by the hash, in any case', () => {
    expect(checkCode(plainEntry(DISPATCHER, { codeHash: hashOf(DISPATCHER).toUpperCase().replace('0X', '0x') }), plainReads(DISPATCHER))).toBe('match')
  })

  it('reads a slot in any case', () => {
    const letters = `0x${'ab'.repeat(20)}`
    const code = recorded('proxy')
    const entry = plainEntry(code, { implementation: { address: letters, codeHash: hashOf(DISPATCHER) }, functions: [] })
    const reads = { code, implementationSlot: wordOf(letters).toUpperCase().replace('0X', '0x'), beaconSlot: ZERO_WORD, implementationCode: DISPATCHER }
    expect(checkCode(entry, reads)).toBe('match')
    expect(checkCode(entry, { ...reads, beaconSlot: `0x${'0'.repeat(63)}A` })).toBe('mismatch: beacon-slot')
  })

  it('says unread, never match, for what the node did not give', () => {
    expect(checkCode(plainEntry(DISPATCHER), { code: undefined, implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD })).toBe('unread')
    expect(checkCode(plainEntry(DISPATCHER), { code: DISPATCHER, implementationSlot: undefined, beaconSlot: ZERO_WORD })).toBe('unread')
    expect(checkCode(plainEntry(DISPATCHER), { code: DISPATCHER, implementationSlot: ZERO_WORD, beaconSlot: undefined })).toBe('unread')
    expect(checkCode(plainEntry(DISPATCHER), {})).toBe('unread')
  })

  it('says unread for a slot that is not a 32-byte word', () => {
    for (const slot of ['0x00', '0x', '', 'zz', `0x${'0'.repeat(63)}`, `0x${'0'.repeat(65)}`, `${'0'.repeat(64)}`]) {
      expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER, { implementationSlot: slot })), slot).toBe('unread')
      expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER, { beaconSlot: slot })), slot).toBe('unread')
    }
  })

  it('says mismatch for a hash that is wrong even when the rest is unread', () => {
    expect(checkCode(plainEntry(DISPATCHER), { code: bytes('00') })).toBe('mismatch: code-hash')
  })

  it('does not match when a proxy slot holds anything', () => {
    expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER, { implementationSlot: wordOf(IMPLEMENTATION) }))).toBe('mismatch: implementation-slot')
    expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER, { beaconSlot: wordOf(IMPLEMENTATION) }))).toBe('mismatch: beacon-slot')
    expect(checkCode(plainEntry(DISPATCHER), plainReads(DISPATCHER, { beaconSlot: `0x${'00'.repeat(31)}01` }))).toBe('mismatch: beacon-slot')
  })

  it('does not match code that holds a DELEGATECALL, even when the hash is the code that holds it', () => {
    const delegating = bytes(bytesToHex(DISPATCHER), '5b 5a f4')
    expect(checkCode(plainEntry(delegating), plainReads(delegating))).toBe('mismatch: delegation')
    const dead = bytes(bytesToHex(DISPATCHER), '5a f4')
    expect(checkCode(plainEntry(dead), plainReads(dead))).toBe('match')
  })

  it('does not match when a function it declares is not dispatched on', () => {
    const entry = plainEntry(DISPATCHER, { functions: [signed('claim(bytes32)'), signed('give(bytes32,address)')] })
    expect(checkCode(entry, plainReads(DISPATCHER))).toBe('mismatch: selector')
  })

  it('does not match when the read of a function is not dispatched on', () => {
    const entry = plainEntry(DISPATCHER, { functions: [{ ...signed('claim(bytes32)'), now: readOf('managerOf(bytes32)') }] })
    expect(checkCode(entry, plainReads(DISPATCHER))).toBe('mismatch: selector')
    const unwrap: NameCallFunction = { ...signed('claim(bytes32)'), nameOf: readOf('nameOfToken(uint256)') }
    expect(checkCode(plainEntry(DISPATCHER, { functions: [unwrap] }), plainReads(DISPATCHER))).toBe('mismatch: selector')
  })

  it('takes a recorded contract with and without a metadata trailer', () => {
    for (const [name, sigs] of [['plainOld', ['owner(bytes32)', 'addr(bytes32)']], ['plainTrailer', ['balanceOf(address)', 'ownerOf(uint256)']]] as const) {
      const code = recorded(name)
      expect(checkCode(plainEntry(code, { functions: sigs.map(signed) }), plainReads(code)), name).toBe('match')
    }
  })
})

describe('the code of a proxy and its implementation', () => {
  const proxy = recorded('proxy')
  const implementation = recorded('implementation')
  const entry = (over: Partial<NameCallContract> = {}): NameCallContract => plainEntry(proxy, {
    implementation: { address: IMPLEMENTATION, codeHash: hashOf(implementation) },
    functions: [signed('proxiableUUID()'), signed('owner()')],
    ...over
  })
  const reads = (over: Partial<ChainReads> = {}): ChainReads => ({ code: proxy, implementationSlot: wordOf(IMPLEMENTATION), beaconSlot: ZERO_WORD, implementationCode: implementation, ...over })

  it('matches when the proxy points at the implementation, which holds the selectors, even though both delegate', () => {
    expect(hasDelegation(proxy)).toBe(true)
    expect(checkCode(entry(), reads())).toBe('match')
  })

  it('looks for the selectors in the implementation, not in the proxy', () => {
    expect(dispatches(proxy, selectorOf('proxiableUUID()'))).toBe(false)
    expect(checkCode(entry({ functions: [signed('claim(bytes32)')] }), reads())).toBe('mismatch: selector')
  })

  it('does not match when the slot names another implementation, none or a beacon', () => {
    expect(checkCode(entry(), reads({ implementationSlot: wordOf(`0x${'44'.repeat(20)}`) }))).toBe('mismatch: implementation-slot')
    expect(checkCode(entry(), reads({ implementationSlot: ZERO_WORD }))).toBe('mismatch: implementation-slot')
    expect(checkCode(entry(), reads({ beaconSlot: wordOf(IMPLEMENTATION) }))).toBe('mismatch: beacon-slot')
  })

  it('does not match when the proxy code or the implementation code is another', () => {
    expect(checkCode(entry(), reads({ code: implementation }))).toBe('mismatch: code-hash')
    expect(checkCode(entry(), reads({ implementationCode: proxy }))).toBe('mismatch: implementation-code-hash')
    const flipped = Uint8Array.from(implementation)
    flipped[100] = (flipped[100] as number) ^ 1
    expect(checkCode(entry(), reads({ implementationCode: flipped }))).toBe('mismatch: implementation-code-hash')
  })

  it('says unread when the implementation or its code was not read', () => {
    expect(checkCode(entry(), reads({ implementationSlot: undefined }))).toBe('unread')
    expect(checkCode(entry(), reads({ implementationCode: undefined }))).toBe('unread')
    expect(checkCode(entry(), { code: proxy })).toBe('unread')
  })

  it('does not look at the selectors of an implementation it could not check by hash', () => {
    expect(checkCode(entry({ functions: [signed('claim(bytes32)')] }), reads({ implementationCode: undefined }))).toBe('unread')
    expect(checkCode(entry({ functions: [signed('claim(bytes32)')] }), reads({ implementationCode: proxy }))).toBe('mismatch: implementation-code-hash')
  })

  it('says a proxy slot of a contract declared plain is a mismatch, and a plain contract declared as a proxy is one too', () => {
    expect(checkCode(plainEntry(proxy), plainReads(proxy))).toBe('mismatch: delegation')
    expect(checkCode(entry(), reads({ code: DISPATCHER, implementationCode: DISPATCHER }))).toBe('mismatch: code-hash')
  })
})

/** Forwards every call to the address in `from`, which is one PUSH and SLOAD or more. */
const forwarder = (from: string, before = ''): Uint8Array => bytes(`${before} 6000 6000 6000 6000 ${from} 5a f4 00`)
const FROM_SLOT = `7f ${ERC1967_IMPLEMENTATION_SLOT.slice(2)} 54`

describe('the outer code of a declared proxy', () => {
  const behind = DISPATCHER
  const judged = (proxy: Uint8Array, over: Partial<NameCallContract> = {}): string => checkCode(plainEntry(proxy, { implementation: { address: IMPLEMENTATION, codeHash: hashOf(behind) }, ...over }),
    { code: proxy, implementationSlot: wordOf(IMPLEMENTATION), beaconSlot: ZERO_WORD, implementationCode: behind })
  const claim = selectorOf('claim(bytes32)').slice(2)

  it('matches when a declared call is handed to the address in the implementation slot', () => {
    expect(judged(forwarder(FROM_SLOT))).toBe('match')
    expect(judged(forwarder(`${FROM_SLOT} 73 ${'ff'.repeat(20)} 16`))).toBe('match')
  })

  it.each([
    ['takes the target from another slot', forwarder('6001 54')],
    ['names its target itself', forwarder(`73 ${'44'.repeat(20)}`)],
    ['writes storage before it hands the call on', forwarder(FROM_SLOT, `6001 7f ${ERC1967_IMPLEMENTATION_SLOT.slice(2)} 55`)],
    ['answers a declared function itself', forwarder(FROM_SLOT, `63 ${claim} 50`)],
    ['hands nothing on', bytes('00')]
  ])('does not match when the outer code %s', (_why, proxy) => {
    expect(judged(proxy)).toBe('mismatch: delegation')
  })

  it('follows only the branch a declared call takes, when the code reads the selector as a masked word', () => {
    // if (calldataload(0) & (0xffffffff << 224)) == claim: hand on to the slot; else: hand on to a target in slot 1
    const head = `6000 35 7f ffffffff ${'00'.repeat(28)} 16 7f ${claim} ${'00'.repeat(28)} 14`
    const other = '6000 6000 6000 6000 6001 54 5a f4 00'
    const jumpAt = bytes(head).length + 3 + bytes(other).length
    const proxy = bytes(head, `60 ${jumpAt.toString(16).padStart(2, '0')} 57`, other, '5b', `6000 6000 6000 6000 ${FROM_SLOT} 5a f4 00`)
    expect(judged(proxy, { functions: [signed('claim(bytes32)')] })).toBe('match')
  })
})
