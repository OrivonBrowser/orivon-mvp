import { CID } from 'multiformats/cid'
import { base32 } from 'multiformats/bases/base32'
import { base36 } from 'multiformats/bases/base36'
import { namehash } from 'viem/ens'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { contenthashAddress, writeContenthash } from '../../../standards/record-writing.js'
import { SWARM_ETH } from '../../../packages/swarm/library/tests/live-vectors.js'
import { base32Lower, base36 as base36Digits, nodeOf, spellContenthash } from '../eth-contenthash.js'

const EIP_1577_IPFS = '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const bytes = (hex: string): Uint8Array => hexToBytes(hex.slice(2))

describe('spelling a contenthash', () => {
  it('spells the EIP-1577 IPFS example as the CIDv1 in base32', () => {
    const expected = `ipfs://${CID.decode(bytes(EIP_1577_IPFS).subarray(2)).toString(base32)}`
    expect(spellContenthash(bytes(EIP_1577_IPFS))).toBe(expected)
    expect(expected.startsWith('ipfs://bafybei')).toBe(true)
  })

  it('spells the swarm.eth value as bzz and the reference of its manifest', () => {
    expect(spellContenthash(bytes(SWARM_ETH.contenthash))).toBe(`bzz://${SWARM_ETH.contenthash.slice('0xe40101fa011b20'.length)}`)
  })

  it('spells a libp2p key as ipns and the base36 key, the form a key is published under', () => {
    const cid = CID.parse(KEY)
    const contenthash = `0xe501${bytesToHex(cid.bytes)}`
    expect(spellContenthash(bytes(contenthash))).toBe(`ipns://${KEY}`)
  })

  it('says the same as the encoder of the resolver side for every address it writes', () => {
    const addresses = ['ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', `ipns://${KEY}`, `bzz://${'ab'.repeat(32)}`]
    for (const address of addresses) {
      const encoded = writeContenthash(address, ['ipfs', 'bzz'])
      expect(encoded.ok, address).toBe(true)
      if (!encoded.ok) continue
      expect(spellContenthash(encoded.bytes)).toBe(address)
      expect(contenthashAddress(encoded.bytes, ['ipfs', 'bzz'])).toBe(address)
    }
  })

  it('reads nothing for a value that is not whole: a short digest, a trailing byte, a CIDv0, an empty value', () => {
    const good = bytes(EIP_1577_IPFS)
    expect(spellContenthash(good.subarray(0, good.length - 1))).toBeNull()
    expect(spellContenthash(Uint8Array.from([...good, 0]))).toBeNull()
    expect(spellContenthash(new Uint8Array(0))).toBeNull()
    expect(spellContenthash(bytes('0xe301'))).toBeNull()
    expect(spellContenthash(bytes('0xe3011220aabb'))).toBeNull()
    const zeroLengthDigest = bytes('0xe3010170 1200'.replace(' ', ''))
    expect(spellContenthash(zeroLengthDigest)).toBeNull()
  })

  it('reads nothing for a namespace it does not spell, or a codec that does not fit its namespace', () => {
    const cid = CID.parse(KEY)
    expect(spellContenthash(bytes(`0xe301${bytesToHex(cid.bytes)}`)), 'a key under ipfs-ns is still a CID of the ipfs kind').toBe(`ipfs://b${base32Lower(cid.bytes)}`)
    const ipfsCid = bytes(EIP_1577_IPFS).subarray(2)
    expect(spellContenthash(bytes(`0xe501${bytesToHex(ipfsCid)}`)), 'a dag-pb CID is not a key').toBeNull()
    expect(spellContenthash(bytes(`0xe401${bytesToHex(ipfsCid)}`)), 'a dag-pb CID is not a swarm manifest').toBeNull()
    expect(spellContenthash(bytes(`0xe801${bytesToHex(ipfsCid)}`)), 'a namespace the spelling does not know').toBeNull()
  })

  it('reads a CID of version 1 only', () => {
    expect(spellContenthash(bytes(`0xe3010270122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f`))).toBeNull()
    expect(spellContenthash(bytes(`0xe3010070122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f`))).toBeNull()
  })

  it('reads a swarm value only when its codec is swarm-manifest', () => {
    expect(spellContenthash(bytes('0xe4010170' + '1b20' + 'ab'.repeat(32)))).toBeNull()
  })

  it('reads a swarm value only when its digest is 32 bytes of keccak-256', () => {
    expect(spellContenthash(bytes('0xe40101fa011a20' + 'ab'.repeat(32)))).toBeNull()
    expect(spellContenthash(bytes('0xe40101fa011b1f' + 'ab'.repeat(31)))).toBeNull()
  })
})

describe('base32 and base36 digits', () => {
  it('match multiformats for any length', () => {
    for (let length = 1; length < 60; length++) {
      const input = Uint8Array.from({ length }, (_, index) => (index * 37 + length * 11 + 1) & 0xff)
      input[0] = 1
      expect(base32Lower(input)).toBe(base32.encode(input).slice(1))
      expect(base36Digits(input)).toBe(base36.encode(input).slice(1))
    }
  })
})

describe('the node of a name', () => {
  it('is the namehash of ENS, for the root and for names of every depth', () => {
    for (const name of ['eth', 'a.eth', 'site.eth', 'www.site.eth', 'a-b_c.sub.domain.eth']) {
      expect(`0x${bytesToHex(nodeOf(name))}`, name).toBe(namehash(name))
    }
  })
})
