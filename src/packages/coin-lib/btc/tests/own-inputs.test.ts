import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { messagePayload } from '../message-frame.js'
import { namedOwnIndexes, namesUnsignedHashType } from '../own-inputs.js'
import { BIP84, BIP86, buildPsbt, ownAddress, ownScript } from './psbt-fixtures.js'

const destination = ownScript(BIP84(30), 'p2wpkh')
const pays = [{ script: destination, amount: 90_000n }]
const spend = (index = 0, proof = false) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof, path: BIP84(index), kind: 'p2wpkh' as const })

describe('the receive indexes a PSBT spends that the wallet allowed', () => {
  it('names the allowed indexes an input of the PSBT spends, once and in order, and no other', () => {
    const built = buildPsbt([spend(5, true), spend(0, true), spend(2, true), spend(5, true), spend(9, true)], [{ script: destination, amount: 400_000n }])
    expect(namedOwnIndexes(built.bytes, BIP84(0), [2, 5, 7])).toEqual([2, 5])
  })

  it('names none when none is allowed, the PSBT spends none of them, or the entry is on the change chain, in another account or on another coin', () => {
    const built = buildPsbt([spend(0, true)], pays)
    expect(namedOwnIndexes(built.bytes, BIP84(0), [])).toEqual([])
    expect(namedOwnIndexes(built.bytes, BIP84(0), [2])).toEqual([])
    expect(namedOwnIndexes(buildPsbt([spend(2, true)], pays).bytes, BIP84(0), [])).toEqual([])
    const other = (path: string) => buildPsbt([{ script: ownScript(path, 'p2wpkh'), amount: 100_000n, proof: true, path, kind: 'p2wpkh' }], pays).bytes
    for (const path of [BIP84(2, 1), `m/84'/0'/1'/0/2`, BIP84(2, 0, 1)]) expect(namedOwnIndexes(other(path), BIP84(0), [2]), path).toEqual([])
  })

  it('names none for a request path that is no Bitcoin one, and for bytes that are no PSBT', () => {
    const built = buildPsbt([spend(2, true)], pays)
    expect(namedOwnIndexes(built.bytes, "m/44'/60'/0'/0/0", [2])).toEqual([])
    expect(namedOwnIndexes(new Uint8Array(40), BIP84(0), [2])).toEqual([])
    expect(namedOwnIndexes(messagePayload(ownAddress(BIP84(0), 'p2wpkh'), new TextEncoder().encode('hi')), BIP84(0), [2])).toEqual([])
  })
})

describe('a hash type the wallet never signs', () => {
  const own = (kind: 'p2wpkh' | 'p2tr', sighashType?: number, index = 0) => {
    const path = kind === 'p2wpkh' ? BIP84(index) : BIP86(index)
    return { script: ownScript(path, kind), amount: 100_000n, proof: true, path, kind, ...(sighashType === undefined ? {} : { sighashType }) }
  }
  /** What the wallet counts as the person's for a request: the scripts of these paths. */
  const ownsOf = (...entries: Array<readonly [string, 'p2wpkh' | 'p2tr']>) => {
    const held = new Set(entries.map(([path, kind]) => hex.encode(ownScript(path, kind))))
    return (script: Uint8Array): boolean => held.has(hex.encode(script))
  }
  const segwit = ownsOf([BIP84(0), 'p2wpkh'], [BIP84(0, 1), 'p2wpkh'])
  const taprootOwns = ownsOf([BIP86(0), 'p2tr'], [BIP86(0, 1), 'p2tr'])
  const namesIn = (inputs: Parameters<typeof buildPsbt>[0], owns: (script: Uint8Array) => boolean): boolean => namesUnsignedHashType(buildPsbt(inputs, pays).bytes, owns)
  const SEGWIT_REFUSED = [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY, SigHash.DEFAULT]
  const TAPROOT_REFUSED = [SigHash.NONE, SigHash.SINGLE, SigHash.ALL_ANYONECANPAY, SigHash.NONE_ANYONECANPAY, SigHash.SINGLE_ANYONECANPAY]

  it.each(SEGWIT_REFUSED)('names a PSBT whose own SegWit input names hash type %i', (type) => {
    expect(namesIn([own('p2wpkh', type)], segwit)).toBe(true)
  })

  it.each(TAPROOT_REFUSED)('names a PSBT whose own Taproot input names hash type %i', (type) => {
    expect(namesIn([own('p2tr', type)], taprootOwns)).toBe(true)
  })

  it('names it when only one of several inputs is the person\'s, and when the proof is still to be read from the network', () => {
    const foreign = { script: destination, amount: 1_000n, proof: true }
    expect(namesIn([foreign, own('p2wpkh', SigHash.NONE)], segwit)).toBe(true)
    expect(namesIn([{ ...own('p2wpkh', SigHash.SINGLE), proof: false }], segwit)).toBe(true)
  })

  it('names an input at the change key of the request\'s own index, which the person owns as well', () => {
    const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(0, 1), kind: 'p2wpkh' as const, sighashType: SigHash.SINGLE }
    expect(namesIn([change], segwit)).toBe(true)
  })

  it('names an input at a receive index the wallet counted beside the request\'s own, and keeps another index out of the person\'s', () => {
    const given = ownsOf([BIP84(0), 'p2wpkh'], [BIP84(0, 1), 'p2wpkh'], [BIP84(3), 'p2wpkh'])
    expect(namesIn([own('p2wpkh', SigHash.NONE, 3)], given)).toBe(true)
    expect(namesIn([own('p2wpkh', SigHash.NONE, 4)], given)).toBe(false)
  })

  it('names nothing of what the wallet signs: no hash type, ALL on either kind and DEFAULT on a Taproot input', () => {
    for (const type of [undefined, SigHash.ALL]) expect(namesIn([own('p2wpkh', type)], segwit), `p2wpkh ${String(type)}`).toBe(false)
    for (const type of [undefined, SigHash.ALL, SigHash.DEFAULT]) expect(namesIn([own('p2tr', type)], taprootOwns), `p2tr ${String(type)}`).toBe(false)
  })

  it('leaves the hash type of an input that is not the person\'s to the page: another script, another account, another coin, and one with no key origin to sign by', () => {
    const type = SigHash.SINGLE_ANYONECANPAY
    const others = [
      { script: destination, amount: 100_000n, proof: true, sighashType: type },
      own('p2wpkh', type, 7),
      { ...own('p2wpkh', type, 0), script: ownScript(`m/84'/0'/1'/0/0`, 'p2wpkh'), path: `m/84'/0'/1'/0/0` },
      { ...own('p2wpkh', type, 0), script: ownScript(BIP84(0, 0, 1), 'p2wpkh'), path: BIP84(0, 0, 1) }
    ]
    for (const other of others) expect(namesIn([own('p2wpkh'), other], segwit), String(other.sighashType)).toBe(false)
    const withoutOrigin = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, sighashType: type }
    expect(namesIn([own('p2wpkh'), withoutOrigin], segwit)).toBe(false)
  })

  it('names nothing for a message, which carries no input, or for bytes that are no PSBT', () => {
    expect(namesUnsignedHashType(messagePayload(ownAddress(BIP84(0), 'p2wpkh'), new TextEncoder().encode('prove it')), segwit)).toBe(false)
    expect(namesUnsignedHashType(new Uint8Array(40), segwit)).toBe(false)
  })
})
