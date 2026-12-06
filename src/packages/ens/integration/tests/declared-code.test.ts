// The ENS package declares contracts by the hash of their code, and the signing sheet words a change only for code that matches it and that the walk of the code accepts. Here the
// declaration meets the real thing: the runtime code of one declared resolver, as mainnet holds it (`mainnet-public-resolver.json`), hashes to the declared hash, and the same
// check the sheet makes finds that it dispatches on the declared functions and hands no call to them to another contract.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { checkCode } from '../../../../wallet/eth/code-walk.js'
import { ENS_CONTRACTS } from '../declaration.js'

interface HeldCode { readonly address: string, readonly codeHash: string, readonly code: string }

const held = JSON.parse(readFileSync(join(import.meta.dirname, 'mainnet-public-resolver.json'), 'utf8')) as HeldCode
const ZERO_WORD = `0x${'00'.repeat(32)}`
const declared = ENS_CONTRACTS.find((entry) => entry.address === held.address)

describe('the declared resolver the fixture chain serves', () => {
  it('is one the ENS package declares, at the hash the code has', () => {
    expect(declared?.codeHash).toBe(held.codeHash)
    expect(`0x${bytesToHex(keccak_256(hexToBytes(held.code.slice(2))))}`).toBe(held.codeHash)
  })

  it('passes the check the sheet makes of a declared contract: its code, both proxy slots empty, every declared function dispatched, no call to one handed on', () => {
    expect(declared).toBeDefined()
    if (declared === undefined) return
    expect(checkCode(declared, { code: hexToBytes(held.code.slice(2)), implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD })).toBe('match')
  })

  it('does not pass for code that is not the declared code', () => {
    if (declared === undefined) return
    const altered = hexToBytes(held.code.slice(2))
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1
    expect(checkCode(declared, { code: altered, implementationSlot: ZERO_WORD, beaconSlot: ZERO_WORD })).toBe('mismatch: code-hash')
  })
})
