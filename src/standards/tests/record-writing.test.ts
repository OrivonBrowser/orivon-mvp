import { describe, expect, it } from 'vitest'
import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base32 } from 'multiformats/bases/base32'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import { bytesToHex, hexToBytes } from 'viem'
import type { Hex } from 'viem'
import { readContenthash, writtenOf } from '../record-reading.js'
import { contenthashAddress, writeContenthash } from '../record-writing.js'
import { SWARM_ETH } from '../../packages/swarm/library/tests/live-vectors.js'

// The first two are the worked examples of EIP-1577 (the contenthash field of a name resolver); the third is the value the swarm.eth resolver holds on
// mainnet (live-vectors.ts). The standards give no key example, so the key vectors are built from the multicodec table the same standards point to: the
// key's protocol code (0xe5) then a CIDv1 whose codec is libp2p-key (0x72).
const EIP_1577_IPFS: { address: string, hex: Hex } = { address: 'ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', hex: '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f' }
const EIP_1577_SWARM: { address: string, hex: Hex } = { address: 'bzz://d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162', hex: '0xe40101fa011b20d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162' }
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const FOLDER = CID.parse(EIP_1577_IPFS.address.slice(7)).toV1().toString()
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
// The record types a caller names: the writer has no default, so each call says which it writes.
const TYPES = ['ipfs', 'bzz']
// An RSA key's CIDv1 spelled in base58btc whose characters, read as a bare peer ID, also decode as a valid multihash (a 30-byte digest under a long code): it is the
// key of its own CID, which the same key spelled in base36 gives.
const RSA_KEY_BASE58 = 'zdvgqHRD4oiyGwJNHyD24QbZuJ6et6gD47czU5xPWrEcjn2Lf'
const RSA_KEY = 'k2k4r8pcdfqbi68b6x6g8tti9k818r7uj4zpo8yf5i2msemfbm4k10io'

const hexOf = (result: ReturnType<typeof writeContenthash>): string | null => result.ok ? bytesToHex(result.bytes) : null

describe('writeContenthash', () => {
  it('writes the IPFS example of EIP-1577 byte for byte, and reads back the CIDv1 of the same content', () => {
    const written = writeContenthash(EIP_1577_IPFS.address, TYPES)
    expect(hexOf(written)).toBe(EIP_1577_IPFS.hex)
    expect(written).toMatchObject({ ok: true, address: `ipfs://${FOLDER}` })
    expect(contenthashAddress(hexToBytes(EIP_1577_IPFS.hex), TYPES)).toBe(`ipfs://${FOLDER}`)
  })

  it('writes the same bytes for the CIDv0 and the CIDv1 spelling of one folder', () => {
    expect(hexOf(writeContenthash(`ipfs://${FOLDER}`, TYPES))).toBe(EIP_1577_IPFS.hex)
  })

  it('writes the Swarm example of EIP-1577 byte for byte', () => {
    expect(hexOf(writeContenthash(EIP_1577_SWARM.address, TYPES))).toBe(EIP_1577_SWARM.hex)
    expect(hexOf(writeContenthash(EIP_1577_SWARM.address.toUpperCase().replace('BZZ://', 'bzz://'), TYPES))).toBe(EIP_1577_SWARM.hex)
    expect(contenthashAddress(hexToBytes(EIP_1577_SWARM.hex), TYPES)).toBe(EIP_1577_SWARM.address)
  })

  it('writes the value the swarm.eth resolver holds, from the reference its feed manifest has', () => {
    const reference = SWARM_ETH.contenthash.slice('0xe40101fa011b20'.length)
    expect(hexOf(writeContenthash(`bzz://${reference}`, TYPES))).toBe(SWARM_ETH.contenthash)
  })

  it('writes a key as its protocol code and the CIDv1 of the key, from its base36 spelling and from its peer id', () => {
    const cid = CID.parse(KEY)
    expect(cid.code).toBe(0x72)
    const expected: Hex = `0xe501${bytesToHex(cid.bytes).slice(2)}`
    expect(hexOf(writeContenthash(`ipns://${KEY}`, TYPES))).toBe(expected)
    expect(expected.startsWith('0xe5010172')).toBe(true)
    const peerId = base58btc.baseEncode(cid.multihash.bytes)
    expect(peerId.startsWith('12D3Koo')).toBe(true)
    expect(hexOf(writeContenthash(`ipns://${peerId}`, TYPES))).toBe(expected)
    expect(writeContenthash(`ipns://${KEY}`, TYPES)).toMatchObject({ ok: true, address: `ipns://${KEY}` })
    expect(contenthashAddress(hexToBytes(expected), TYPES)).toBe(`ipns://${KEY}`)
  })

  it('writes the key of a sha-256 peer id (Qm...) as a libp2p-key too', () => {
    const digest = Digest.decode(base58btc.baseDecode('QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'))
    const key = CID.createV1(0x72, digest).toString(base36)
    expect(hexOf(writeContenthash('ipns://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', TYPES))).toBe(hexOf(writeContenthash(`ipns://${key}`, TYPES)))
    expect(writeContenthash(`ipns://${key}`, TYPES).ok).toBe(true)
  })

  it('writes the key of a base32 or a base58btc CIDv1 as the bytes and the address of its base36 spelling', () => {
    const cid = CID.parse(KEY)
    const expected = hexOf(writeContenthash(`ipns://${KEY}`, TYPES))
    expect(expected).toBe(`0xe501${bytesToHex(cid.bytes).slice(2)}`)
    for (const spelled of [cid.toString(base32), cid.toString(base58btc)]) {
      expect(spelled.startsWith('bafz') || spelled.startsWith('z'), spelled).toBe(true)
      expect(hexOf(writeContenthash(`ipns://${spelled}`, TYPES)), spelled).toBe(expected)
      expect(writeContenthash(`ipns://${spelled}`, TYPES), spelled).toMatchObject({ ok: true, address: `ipns://${KEY}` })
    }
  })

  it('writes a mixed-case base36 key as the key of its lowercase spelling, and refuses the upper-case base36 prefix', () => {
    const mixed = KEY.replace('qzi5', 'QZI5')
    expect(mixed).not.toBe(KEY)
    expect(hexOf(writeContenthash(`ipns://${mixed}`, TYPES))).toBe(hexOf(writeContenthash(`ipns://${KEY}`, TYPES)))
    expect(writeContenthash(`ipns://${mixed}`, TYPES)).toMatchObject({ ok: true, address: `ipns://${KEY}` })
    expect(writeContenthash(`ipns://${KEY.toUpperCase()}`, TYPES).ok).toBe(false)
  })

  it('writes the key of an RSA key spelled as a base58btc CIDv1 that a bare peer id read would also take, as the key of its own CID', () => {
    const cid = CID.parse(RSA_KEY_BASE58)
    expect(cid.code).toBe(0x72)
    expect(cid.toString(base36)).toBe(RSA_KEY)
    expect(() => Digest.decode(base58btc.baseDecode(RSA_KEY_BASE58))).not.toThrow()
    const expected: Hex = `0xe501${bytesToHex(cid.bytes).slice(2)}`
    expect(hexOf(writeContenthash(`ipns://${RSA_KEY_BASE58}`, TYPES))).toBe(expected)
    expect(hexOf(writeContenthash(`ipns://${RSA_KEY}`, TYPES))).toBe(expected)
    expect(writeContenthash(`ipns://${RSA_KEY_BASE58}`, TYPES)).toMatchObject({ ok: true, address: `ipns://${RSA_KEY}` })
  })

  it('refuses a base32 content id whose body is upper case, where it would read back as another spelling of the content', () => {
    expect(writeContenthash(`ipfs://${FOLDER}`, TYPES).ok).toBe(true)
    expect(writeContenthash(`ipfs://b${FOLDER.slice(1).toUpperCase()}`, TYPES).ok).toBe(false)
    expect(writeContenthash(`ipfs://${FOLDER.toUpperCase()}`, TYPES).ok).toBe(false)
  })

  it('reads back as the address it was written from, for each form, through the codec of the types', () => {
    for (const address of [EIP_1577_SWARM.address, `ipns://${KEY}`, `ipfs://${FOLDER}`]) {
      const written = writeContenthash(address, TYPES)
      expect(written.ok).toBe(true)
      if (!written.ok) continue
      expect(written.address).toBe(address)
      expect(contenthashAddress(written.bytes, TYPES)).toBe(address)
      const read = readContenthash(written.bytes)
      expect(read === undefined ? undefined : writtenOf(read)?.value).toBe(address)
      expect(read?.kind).not.toBe('unsupported')
    }
  })

  it('refuses every other type and form', () => {
    const dagCbor = CID.createV1(0x71, CID.parse(FOLDER).multihash).toString()
    const refused = [
      '', 'ipfs://', 'ipns://', 'bzz://', 'https://example.com', 'http://example.com/a', 'ar://abc', 'ipfs:' + FOLDER, FOLDER, 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      `ipfs://${FOLDER}/index.html`, `ipfs://${FOLDER}?x=1`, `ipfs://${FOLDER}#a`, ` ipfs://${FOLDER}`, `ipfs://${FOLDER} `, `IPFS://${FOLDER}`, `ipfs://${dagCbor}`, 'ipfs://not-a-cid', 'ipfs://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8',
      'ipns://example.com', 'ipns://app.uniswap.org', `ipns://${KEY}/path`, `ipns://${FOLDER}`, `ipns://${KEY.slice(0, -2)}`, 'ipns://12D3Koo',
      'bzz://abcd', `bzz://${'a'.repeat(63)}`, `bzz://${'a'.repeat(65)}`, `bzz://${'a'.repeat(128)}`, `bzz://${'g'.repeat(64)}`, `bzz://${'a'.repeat(64)}/index.html`, `bzz://${'a'.repeat(64)}?x`, 'bzz://example.eth'
    ]
    for (const address of refused) expect(writeContenthash(address, TYPES).ok, JSON.stringify(address)).toBe(false)
  })

  it('refuses a multihash longer than a 512-bit digest and its header, a content id or a key', () => {
    const long = Digest.create(0x12, new Uint8Array(65))
    expect(writeContenthash(`ipfs://${CID.createV1(0x70, long).toString()}`, TYPES).ok).toBe(false)
    expect(writeContenthash(`ipns://${CID.createV1(0x72, long).toString(base36)}`, TYPES).ok).toBe(false)
    const widest = Digest.create(0x12, new Uint8Array(64))
    expect(writeContenthash(`ipfs://${CID.createV1(0x70, widest).toString()}`, TYPES).ok).toBe(true)
    expect(writeContenthash(`ipns://${CID.createV1(0x72, widest).toString(base36)}`, TYPES).ok).toBe(true)
  })

  it('writes a raw file as it writes a folder, and no other structure', () => {
    const digest = CID.parse(FOLDER).multihash
    expect(writeContenthash(`ipfs://${CID.createV1(0x55, digest).toString()}`, TYPES).ok).toBe(true)
    for (const code of [0x71, 0x72, 0x0129, 0x78]) expect(writeContenthash(`ipfs://${CID.createV1(code, digest).toString()}`, TYPES).ok, String(code)).toBe(false)
  })
})

describe('the types it writes', () => {
  it('writes the records of a type whose data gives a contenthash code and a text form, when the caller names it', () => {
    const written = writeContenthash(`ar://${ARWEAVE_ID}`, ['arw'])
    expect(written).toMatchObject({ ok: true, address: `ar://${ARWEAVE_ID}` })
    if (!written.ok) return
    const code = varint.encodeTo(11704592, new Uint8Array(varint.encodingLength(11704592)))
    const id = Uint8Array.from(Buffer.from(ARWEAVE_ID, 'base64url'))
    expect(id.length).toBe(32)
    expect(bytesToHex(written.bytes)).toBe(bytesToHex(Uint8Array.from([...code, ...id])))
    expect(readContenthash(written.bytes)).toEqual({ kind: 'content', type: 'arw', identity: `arw:${ARWEAVE_ID}` })
    expect(contenthashAddress(written.bytes, ['arw'])).toBe(`ar://${ARWEAVE_ID}`)
    expect(contenthashAddress(written.bytes, TYPES)).toBeNull()
    for (const wrong of [`ar://${ARWEAVE_ID.slice(1)}`, `ar://${ARWEAVE_ID}x`, `ar://${ARWEAVE_ID}/index.html`, 'ar://abc']) expect(writeContenthash(wrong, ['arw']).ok, wrong).toBe(false)
  })

  it('writes only the types named, and names only an address of them', () => {
    const swarm = EIP_1577_SWARM.address
    expect(writeContenthash(swarm, ['ipfs']).ok).toBe(false)
    expect(writeContenthash(EIP_1577_IPFS.address, ['bzz']).ok).toBe(false)
    expect(writeContenthash(`ipns://${KEY}`, ['bzz']).ok).toBe(false)
    expect(writeContenthash(`ar://${ARWEAVE_ID}`, ['ipfs', 'bzz']).ok).toBe(false)
    expect(hexOf(writeContenthash(swarm, ['ipfs', 'bzz']))).toBe(EIP_1577_SWARM.hex)
    expect(hexOf(writeContenthash(`ipns://${KEY}`, ['ipfs']))).toBe(hexOf(writeContenthash(`ipns://${KEY}`, TYPES)))
    expect(writeContenthash(`ar://${ARWEAVE_ID}`, []).ok).toBe(false)
    expect(contenthashAddress(hexToBytes(EIP_1577_SWARM.hex), ['ipfs'])).toBeNull()
    expect(contenthashAddress(hexToBytes(EIP_1577_IPFS.hex), ['bzz'])).toBeNull()
    expect(contenthashAddress(hexToBytes(EIP_1577_SWARM.hex), ['ipfs', 'bzz'])).toBe(swarm)
    expect(writeContenthash(swarm, []).ok).toBe(false)
  })
})

describe('contenthashAddress', () => {
  it('names no address for an empty record or a kind that is not written', () => {
    expect(contenthashAddress(new Uint8Array(), TYPES)).toBeNull()
    expect(contenthashAddress(new Uint8Array([0xe3]), TYPES)).toBeNull()
    expect(contenthashAddress(new Uint8Array([0xb4, 0x24, 1]), TYPES)).toBeNull()
  })

  it('names no address for the text of a type that has no code, nor for a value of a code that is not read', () => {
    expect(contenthashAddress(new TextEncoder().encode(`eth://0x${'ab'.repeat(20)}`), TYPES)).toBeNull()
    expect(contenthashAddress(Uint8Array.from([0xbc, 0x03, 0x01, 0x02]), TYPES)).toBeNull()
  })
})
