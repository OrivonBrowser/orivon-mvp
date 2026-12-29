import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NameCallContract, NameCallFunction } from '../../../../../contracts/index.js'
import { selectorOf } from '../../../../coin-lib/eth/abi-read.js'
import { traceDelegations } from '../code-trace.js'
import { ERC1967_IMPLEMENTATION_SLOT, callReachesNoDelegation, checkCode, delegatesOnlyToItself, dispatches } from '../code-walk.js'

const bytes = (...parts: string[]): Uint8Array => Uint8Array.from(Buffer.from(parts.join('').replace(/\s/g, ''), 'hex'))
const hashOf = (code: Uint8Array): string => `0x${bytesToHex(keccak_256(code))}`
const ZERO_WORD = `0x${'00'.repeat(32)}`

/** Runtime code recorded from Ethereum mainnet (`eth_getCode`): three resolvers that each hold one self-delegation, and a proxy. */
const recorded = (address: string): Uint8Array => hexToBytes(readFileSync(join(import.meta.dirname, 'chain-code', `${address.toLowerCase()}.hex`), 'utf8').trim().slice(2))
const RESOLVERS = [
  { address: '0xF29100983E058B709F3D539b0c765937B804AC15', hash: '0x186d03e26f6e0224269c8f7f13a6334d625f1b83812db2045ac7de4f292e9336', delegatecallAt: 0x23e1, addressAt: 0x23a3, hasNodeCheck: true },
  { address: '0x231b0Ee14048e9dCcD1d247744d114a4EB5E8E63', hash: '0x19257636fde18e27704b400659de2cbaab55488586c18cd5b6d67f6417c8c19a', delegatecallAt: 0x1f93, addressAt: 0x1f55, hasNodeCheck: true },
  { address: '0x4976fb03C32e5B8cfe2b6cCB31c09Ba78EBaBa41', hash: '0x0370d116c18db61a2f90643faa12e3ae22a0b7d518ce868fe3f85e2f0d299fe5', delegatecallAt: 0x157b, addressAt: 0x14eb, hasNodeCheck: false }
] as const
const USDC_PROXY = '0xA0b86991c6218b36c1d19d4a2e9eB0cE3606eB48'
const SHOWN = ['setContenthash(bytes32,bytes)', 'contenthash(bytes32)', 'setAddr(bytes32,address)', 'text(bytes32,string)']

describe('the three resolvers that delegate to themselves', () => {
  for (const resolver of RESOLVERS) {
    const code = recorded(resolver.address)

    it(`${resolver.address.slice(0, 8)}: is the recorded code, with one DELEGATECALL that every path gives its own address`, () => {
      expect(hashOf(code)).toBe(resolver.hash)
      expect(code[resolver.delegatecallAt]).toBe(0xf4)
      expect(code[resolver.addressAt]).toBe(0x30)
      const trace = traceDelegations(code)
      expect(trace).toMatchObject({ complete: true, delegations: [{ at: resolver.delegatecallAt, toSelf: true }] })
      expect(delegatesOnlyToItself(code)).toBe(true)
    })

    it(`${resolver.address.slice(0, 8)}: lets a call to each function a sheet shows reach no delegation`, () => {
      for (const signature of SHOWN) {
        expect(dispatches(code, selectorOf(signature)), signature).toBe(true)
        expect(traceDelegations(code, selectorOf(signature)), signature).toMatchObject({ complete: true, delegations: [] })
        expect(callReachesNoDelegation(code, selectorOf(signature)), signature).toBe(true)
      }
    })

    it(`${resolver.address.slice(0, 8)}: refuses a call to a function that runs other calls`, () => {
      expect(callReachesNoDelegation(code, selectorOf('multicall(bytes[])'))).toBe(false)
      expect(traceDelegations(code, selectorOf('multicall(bytes[])'))).toMatchObject({ complete: true, delegations: [{ at: resolver.delegatecallAt, toSelf: true }] })
      // The oldest resolver has no node-checked batch: a declaration that lists one is refused for the function it lacks.
      expect(dispatches(code, selectorOf('multicallWithNodeCheck(bytes32,bytes[])'))).toBe(resolver.hasNodeCheck)
      expect(callReachesNoDelegation(code, selectorOf('multicallWithNodeCheck(bytes32,bytes[])'))).toBe(!resolver.hasNodeCheck)
    })

    it(`${resolver.address.slice(0, 8)}: is refused when ADDRESS is any other instruction that gives an address`, () => {
      for (const [name, replacement] of [['CALLER', 0x33], ['ORIGIN', 0x32]] as const) {
        const changed = Uint8Array.from(code)
        changed[resolver.addressAt] = replacement
        expect(traceDelegations(changed), name).toMatchObject({ complete: true, delegations: [{ at: resolver.delegatecallAt, toSelf: false }] })
        expect(delegatesOnlyToItself(changed), name).toBe(false)
      }
    })

    it(`${resolver.address.slice(0, 8)}: costs a fraction of what a trace may spend`, () => {
      const whole = traceDelegations(code)
      expect(whole.complete && whole.states < 20_000 && whole.steps < 250_000).toBe(true)
    })
  }

  it('is a match for a declaration of the functions a sheet shows, and a mismatch for one that lists a batch', () => {
    const fn = (signature: string): NameCallFunction => ({ signature, shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }] })
    for (const resolver of RESOLVERS) {
      const code = recorded(resolver.address)
      const entry = (functions: NameCallFunction[]): NameCallContract => ({ chainId: 1, address: `0x${'11'.repeat(20)}`, codeHash: resolver.hash, namespace: '.demo', functions })
      const reads = { code, implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD }
      expect(checkCode(entry(SHOWN.map(fn)), reads), resolver.address).toBe('match')
      expect(checkCode(entry([fn('setContenthash(bytes32,bytes)'), fn('multicall(bytes[])')]), reads), resolver.address).toBe('mismatch: call-delegation')
    }
  })
})

describe('a plain contract that delegates elsewhere', () => {
  it('is refused: the USDC proxy gives its DELEGATECALL an address it read from storage', () => {
    const code = recorded(USDC_PROXY)
    expect(traceDelegations(code)).toMatchObject({ complete: true, delegations: [{ toSelf: false }] })
    expect(delegatesOnlyToItself(code)).toBe(false)
    const entry: NameCallContract = { chainId: 1, address: `0x${'11'.repeat(20)}`, codeHash: hashOf(code), namespace: '.demo', functions: [] }
    expect(checkCode(entry, { code, implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD })).toBe('mismatch: delegation')
  })
})

/** Six words for a DELEGATECALL, the address among them: the ones a call to the contract itself pushes, and the ones a call to `address` pushes. */
const DELEGATE = (address: string): string => `6000 6000 6000 6000 ${address} 5a f4`
const SELF = DELEGATE('30')
const MASK_20_BYTES = `73 ${'ff'.repeat(20)}`
const MASK_BY_SHIFT = '6001 60a0 1b 6001 90 03'

describe('the address of a DELEGATECALL', () => {
  const gives = (...parts: string[]): boolean | undefined => {
    const trace = traceDelegations(bytes(...parts, '00'))
    return trace.complete ? trace.delegations[0]?.toSelf : undefined
  }

  it('is the contract itself when it is the ADDRESS instruction, with or without a mask of 20 bytes in either form', () => {
    expect(gives(SELF)).toBe(true)
    expect(gives(`6000 6000 6000 6000 30 ${MASK_20_BYTES} 16 5a f4`)).toBe(true)
    expect(gives(`6000 6000 6000 6000 ${MASK_20_BYTES} 30 16 5a f4`)).toBe(true)
    expect(gives(`6000 6000 6000 6000 30 ${MASK_BY_SHIFT} 16 5a f4`)).toBe(true)
    expect(gives('6000 6000 6000 6000 30 80 90 50 5a f4')).toBe(true)
  })

  it('is another address when it is anything else: a caller, a read, a constant or the ADDRESS under a mask that is not 20 bytes', () => {
    expect(gives(DELEGATE('33'))).toBe(false)
    expect(gives(DELEGATE('32'))).toBe(false)
    expect(gives(DELEGATE('6000 35'))).toBe(false)
    expect(gives(DELEGATE(`73 ${'11'.repeat(20)}`))).toBe(false)
    expect(gives(`6000 6000 6000 6000 30 72 ${'ff'.repeat(19)} 16 5a f4`)).toBe(false)
    expect(gives(`6000 6000 6000 6000 30 6001 01 5a f4`)).toBe(false)
    expect(gives(`6000 6000 6000 6000 30 6000 52 6000 51 5a f4`)).toBe(false)
  })

  it('is another address for a CALLCODE, however the address is given', () => {
    expect(traceDelegations(bytes('6000 6000 6000 6000 6000 30 5a f2 00'))).toMatchObject({ complete: true, delegations: [{ toSelf: false }] })
    expect(delegatesOnlyToItself(bytes('6000 6000 6000 6000 6000 30 5a f2 00'))).toBe(false)
    expect(delegatesOnlyToItself(bytes(SELF, '6000 6000 6000 6000 6000 30 5a f2 00'))).toBe(false)
  })

  it('is refused when one path gives the contract and another gives a caller, though both reach the same DELEGATECALL', () => {
    // A JUMPI on a word of calldata: the fall-through pushes the caller, the branch the contract, and both meet at the JUMPDEST before GAS.
    const code = bytes('6000 35 6012 57', '6000 6000 6000 6000 33 601c 56', '5b 6000 6000 6000 6000 30', '5b 5a f4 00')
    expect(code[0x12]).toBe(0x5b)
    expect(code[0x1c]).toBe(0x5b)
    expect(traceDelegations(code)).toMatchObject({ complete: true, delegations: [{ at: 0x1e, toSelf: false }] })
    expect(delegatesOnlyToItself(code)).toBe(false)
  })

  it('is not asked of code that holds no DELEGATECALL that can run', () => {
    expect(delegatesOnlyToItself(bytes('6000 6000 fd f4'))).toBe(true)
    expect(callReachesNoDelegation(bytes('6000 6000 fd f4'), '0xaabbccdd')).toBe(true)
  })
})

/** A JUMPI on `condition` that jumps over a self-delegation when the condition is not 0, and falls into it when it is. */
function over (condition: string): Uint8Array {
  const length = bytes(condition).length
  return bytes(condition, `60 ${(length + 14).toString(16).padStart(2, '0')} 57`, SELF, '5b 00')
}

describe('what a trace follows', () => {
  it('takes a jump only where its constant condition sends it', () => {
    expect(traceDelegations(over('6001'))).toMatchObject({ complete: true, delegations: [] })
    expect(traceDelegations(over('6000'))).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    // A word the walk cannot tell is followed both ways.
    expect(traceDelegations(over('6000 35'))).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
  })

  it('folds SHL, SHR, SUB, AND, OR, EQ, LT, GT and ISZERO of constants, and nothing else', () => {
    for (const condition of ['6001 6002 11', '6002 6001 10', '6003 6003 14', '6000 15', '6001 6001 1b 6002 14', '6004 6002 1c 6001 14', '6001 6002 03 6001 14', '6003 6001 16', '6000 6001 17']) {
      expect(traceDelegations(over(condition)), condition).toMatchObject({ complete: true, delegations: [] })
    }
    // Each of these is 0, or not a constant, so the DELEGATECALL is reached.
    for (const condition of ['6001 6001 11', '6001 6001 10', '6001 6002 14', '6001 15', '6001 6002 16', '6001 6001 01', '6001 6001 02', '6001 6001 06']) {
      expect(traceDelegations(over(condition)), condition).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    }
  })

  it('does not merge paths: two paths that push different targets are both followed through the JUMPDEST they meet at', () => {
    // The fall-through pushes 0x13 and jumps to the JUMPDEST at 0x0f, the branch to 0x0c pushes 0x15 and falls into it; 0x0f jumps to either.
    // Merged into one state at 0x0f, the target would be unknown and the trace would stop; here it reaches a DELEGATECALL to a caller at 0x15 and stays complete.
    const code = bytes('6000 35 600c 57 6013 600f 56 00 5b 6015 5b 56 00 00 5b 00 5b', DELEGATE('33'), '00')
    expect([0x0c, 0x0f, 0x13, 0x15].map((at) => code[at])).toEqual([0x5b, 0x5b, 0x5b, 0x5b])
    expect(traceDelegations(code)).toMatchObject({ complete: true, delegations: [{ toSelf: false }] })
  })

  it('stops, proving nothing, at a jump whose target it cannot tell', () => {
    expect(traceDelegations(bytes('6000 35 56 00'))).toMatchObject({ complete: false, why: 'jump' })
    expect(traceDelegations(bytes('6000 35 6000 35 57 00'))).toMatchObject({ complete: false, why: 'jump' })
    expect(delegatesOnlyToItself(bytes(SELF, '6000 35 56'))).toBe(false)
    expect(callReachesNoDelegation(bytes(SELF, '6000 35 56'), '0xaabbccdd')).toBe(false)
  })

  it('ends a path that jumps to anything but a JUMPDEST, as the machine does, and a jump past the code', () => {
    expect(traceDelegations(bytes('6003 56 f4'))).toMatchObject({ complete: true, delegations: [] })
    expect(traceDelegations(bytes('6005 56 5b 00'))).toMatchObject({ complete: true, delegations: [] })
    expect(traceDelegations(bytes(`7f ${'ff'.repeat(32)} 56`, SELF))).toMatchObject({ complete: true, delegations: [] })
    // 0x5b inside the data of a PUSH is no JUMPDEST.
    expect(traceDelegations(bytes('6004 56 61 5b00', SELF))).toMatchObject({ complete: true, delegations: [] })
  })

  it('stops, proving nothing, at a stack that runs dry and at an instruction it does not know', () => {
    expect(traceDelegations(bytes('01'))).toMatchObject({ complete: false, why: 'stack' })
    expect(traceDelegations(bytes('6000 81'))).toMatchObject({ complete: false, why: 'stack' })
    expect(traceDelegations(bytes('6000 91'))).toMatchObject({ complete: false, why: 'stack' })
    expect(traceDelegations(bytes('0c'))).toMatchObject({ complete: false, why: 'instruction' })
    expect(traceDelegations(bytes('5a ef 00'))).toMatchObject({ complete: false, why: 'instruction' })
    expect(delegatesOnlyToItself(bytes('01', SELF))).toBe(false)
  })

  it('ends a path whose stack passes 1024 words, which cannot go on, and a loop that goes round with the same stack', () => {
    expect(traceDelegations(bytes('5b 6001 6000 56'))).toMatchObject({ complete: true, delegations: [] })
    expect(traceDelegations(bytes('5b 6000 56'))).toMatchObject({ complete: true, delegations: [] })
  })

  it('reads a PUSH that runs past the end as the machine does, zeros after its bytes', () => {
    expect(traceDelegations(bytes('7f 11'))).toMatchObject({ complete: true, delegations: [] })
  })
})

/** A word of calldata read, a JUMPI on it, and a 0 or a 1 left on the stack: each stage doubles the stacks a path can have, so no two meet. */
function fanOut (stages: number): Uint8Array {
  const out: number[] = []
  for (let stage = 0; stage < stages; stage++) {
    const at = stage * 17
    const push2 = (value: number): number[] => [0x61, value >> 8, value & 0xff]
    out.push(0x60, 0x00, 0x35, ...push2(at + 13), 0x57, 0x60, 0x00, ...push2(at + 16), 0x56, 0x5b, 0x60, 0x01, 0x5b)
  }
  return Uint8Array.from([...out, ...bytes(SELF, '00')])
}

describe('the limits of a trace', () => {
  it('proves a contract with a few branches, and gives up on one with more states than it may spend, never accepting', () => {
    expect(traceDelegations(fanOut(3))).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    expect(delegatesOnlyToItself(fanOut(3))).toBe(true)
    expect(traceDelegations(fanOut(8), undefined, { states: 100, steps: 1_000_000 })).toMatchObject({ complete: false, why: 'limit' })
    expect(traceDelegations(fanOut(8), undefined, { states: 100_000, steps: 100 })).toMatchObject({ complete: false, why: 'limit' })
    expect(delegatesOnlyToItself(fanOut(18))).toBe(false)
    expect(callReachesNoDelegation(fanOut(18), '0xaabbccdd')).toBe(false)
  })
})

/** A contract that reads the first four bytes of the calldata and goes to the body of the function that has them, or reverts. */
function dispatcher (branches: ReadonlyArray<readonly [string, string]>, head = '6000 35 60e0 1c'): Uint8Array {
  let at = bytes(head).length + 11 * branches.length + 5
  const offsets = branches.map(([, body]) => {
    const here = at
    at += 1 + bytes(body).length
    return here
  })
  const compares = branches.map(([selector], index) => `80 63 ${selector.slice(2)} 14 61 ${(offsets[index] as number).toString(16).padStart(4, '0')} 57`)
  return bytes(head, ...compares, '6000 6000 fd', ...branches.map(([, body]) => `5b ${body}`))
}
const CLEAN = '00'
const DELEGATING = `${SELF} 00`

describe('a call to a selector', () => {
  const A = selectorOf('claim(bytes32)')
  const B = selectorOf('batch(bytes[])')
  const code = dispatcher([[A, CLEAN], [B, DELEGATING]])

  it('follows the branch of its own selector, and the delegation in another branch is no concern of it', () => {
    expect(dispatches(code, A)).toBe(true)
    expect(traceDelegations(code, A)).toMatchObject({ complete: true, delegations: [] })
    expect(traceDelegations(code, B)).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    expect(callReachesNoDelegation(code, A)).toBe(true)
    expect(callReachesNoDelegation(code, B)).toBe(false)
    expect(delegatesOnlyToItself(code)).toBe(true)
  })

  it('follows every branch when no selector is given, since the calldata is then unknown', () => {
    expect(traceDelegations(code)).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
  })

  it('reaches the fall-through of a dispatcher for a selector it does not have', () => {
    expect(traceDelegations(code, '0x12345678')).toMatchObject({ complete: true, delegations: [] })
  })

  it('reads the selector from the first word through a shift of 224 or more, and nothing else', () => {
    // SHR of the word by `shift`, compared with 0, and a jump over the STOP to a self-delegation when they are equal.
    const shifted = (shift: string): Uint8Array => bytes(`6000 35 ${shift} 1c 6000 14 60 ${(11 + bytes(shift).length).toString(16).padStart(2, '0')} 57 00 5b`, SELF, '00')
    // 0xe0 leaves the four bytes, which are 0 only for the selector 0x00000000.
    expect(traceDelegations(shifted('60e0'), '0x00000000')).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    expect(traceDelegations(shifted('60e0'), '0x00000001')).toMatchObject({ complete: true, delegations: [] })
    // A shift under 224 leaves bytes the call does not fix, so both ways are followed.
    expect(traceDelegations(shifted('60d0'), '0x00000001')).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    // A shift of 256 or more leaves 0, whatever the selector.
    expect(traceDelegations(shifted('610100'), '0x00000001')).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
  })

  it('refuses a dispatcher it cannot follow by selector, never taking the branch of a selector as the only one a call reaches', () => {
    // An early compiler makes the selector with a DIV, which the walk does not fold, so every branch counts.
    const old = dispatcher([[A, CLEAN], [B, DELEGATING]], `6000 35 7c 01${'00'.repeat(28)} 90 04`)
    expect(traceDelegations(old, A)).toMatchObject({ complete: true, delegations: [{ toSelf: true }] })
    expect(callReachesNoDelegation(old, A)).toBe(false)
  })
})

describe('the code that runs behind a proxy', () => {
  const IMPLEMENTATION = `0x${'33'.repeat(20)}`
  const wordOf = (address: string): string => `0x${'00'.repeat(12)}${address.slice(2)}`
  // Hands every call to the address in the ERC-1967 implementation slot.
  const proxy = bytes(`6000 6000 6000 6000 7f ${ERC1967_IMPLEMENTATION_SLOT.slice(2)} 54 5a f4 00`)
  const A = selectorOf('claim(bytes32)')
  const B = selectorOf('batch(bytes[])')
  const behind = dispatcher([[A, CLEAN], [B, DELEGATING]])
  const fn = (signature: string): NameCallFunction => ({ signature, shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }] })
  const entry = (signature: string): NameCallContract => ({
    chainId: 1, address: `0x${'11'.repeat(20)}`, codeHash: hashOf(proxy), namespace: '.demo', functions: [fn(signature)],
    implementation: { address: IMPLEMENTATION, codeHash: hashOf(behind) }
  })
  const reads = { code: proxy, implementationSlot: wordOf(IMPLEMENTATION), beaconSlot: ZERO_WORD, implementationCode: behind }

  it('is held to the same rule: a declared call reaches no delegation in the implementation', () => {
    expect(checkCode(entry('claim(bytes32)'), reads)).toBe('match')
    expect(checkCode(entry('batch(bytes[])'), reads)).toBe('mismatch: call-delegation')
  })

  it('is not held to the rule of a plain contract: the proxy and its implementation delegate to what they like', () => {
    expect(delegatesOnlyToItself(proxy)).toBe(false)
    expect(checkCode(entry('claim(bytes32)'), reads)).toBe('match')
  })

  it('is refused when the proxy takes its target from another slot, as the USDC proxy does', () => {
    const usdc = recorded(USDC_PROXY)
    const declared = { ...entry('claim(bytes32)'), codeHash: hashOf(usdc) }
    expect(checkCode(declared, { ...reads, code: usdc })).toBe('mismatch: delegation')
  })
})
