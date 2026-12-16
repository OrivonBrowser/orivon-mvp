import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import { bytesToHex, hexToBytes } from 'viem'
import type { Hex } from 'viem'
import { readContenthash } from '../../../standards/record-reading.js'
import { contenthashAddress, encodeContenthash } from '../contenthash-encode.js'
import { SWARM_ETH } from '../../../packages/swarm/library/tests/live-vectors.js'

// The first two are the worked examples of EIP-1577 (the contenthash field of ENS resolvers); the third is the value the
// swarm.eth resolver holds on mainnet (live-vectors.ts). The standards give no IPNS example, so the IPNS vectors are built
// from the multicodec table the same standards point to: ipns-ns (0xe5) then a CIDv1 whose codec is libp2p-key (0x72).
const EIP_1577_IPFS: { address: string, hex: Hex } = { address: 'ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', hex: '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f' }
const EIP_1577_SWARM: { address: string, hex: Hex } = { address: 'bzz://d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162', hex: '0xe40101fa011b20d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162' }
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'

const hexOf = (result: ReturnType<typeof encodeContenthash>): string | null => result.ok ? bytesToHex(result.bytes) : null

describe('encodeContenthash', () => {
  it('writes the IPFS example of EIP-1577 byte for byte, and reads back the CIDv1 of the same content', () => {
    const encoded = encodeContenthash(EIP_1577_IPFS.address)
    expect(hexOf(encoded)).toBe(EIP_1577_IPFS.hex)
    const v1 = CID.parse('QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4').toV1().toString()
    expect(encoded).toMatchObject({ ok: true, address: `ipfs://${v1}` })
    expect(contenthashAddress(hexToBytes(EIP_1577_IPFS.hex))).toBe(`ipfs://${v1}`)
  })

  it('writes the same bytes for the CIDv0 and the CIDv1 spelling of one folder', () => {
    const v1 = CID.parse('QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4').toV1().toString()
    expect(hexOf(encodeContenthash(`ipfs://${v1}`))).toBe(EIP_1577_IPFS.hex)
  })

  it('writes the Swarm example of EIP-1577 byte for byte', () => {
    expect(hexOf(encodeContenthash(EIP_1577_SWARM.address))).toBe(EIP_1577_SWARM.hex)
    expect(hexOf(encodeContenthash(EIP_1577_SWARM.address.toUpperCase().replace('BZZ://', 'bzz://')))).toBe(EIP_1577_SWARM.hex)
    expect(contenthashAddress(hexToBytes(EIP_1577_SWARM.hex))).toBe(EIP_1577_SWARM.address)
  })

  it('writes the value the swarm.eth resolver holds, from the reference its feed manifest has', () => {
    const reference = SWARM_ETH.contenthash.slice('0xe40101fa011b20'.length)
    expect(hexOf(encodeContenthash(`bzz://${reference}`))).toBe(SWARM_ETH.contenthash)
  })

  it('writes an IPNS key as ipns-ns and the CIDv1 of the key, from its base36 spelling and from its peer id', () => {
    const cid = CID.parse(KEY)
    expect(cid.code).toBe(0x72)
    const expected: Hex = `0xe501${bytesToHex(cid.bytes).slice(2)}`
    expect(hexOf(encodeContenthash(`ipns://${KEY}`))).toBe(expected)
    expect(expected.startsWith('0xe5010172')).toBe(true)
    const peerId = base58btc.baseEncode(cid.multihash.bytes)
    expect(peerId.startsWith('12D3Koo')).toBe(true)
    expect(hexOf(encodeContenthash(`ipns://${peerId}`))).toBe(expected)
    expect(encodeContenthash(`ipns://${KEY}`)).toMatchObject({ ok: true, address: `ipns://${KEY}` })
    expect(contenthashAddress(hexToBytes(expected))).toBe(`ipns://${KEY}`)
  })

  it('writes the key of a sha-256 peer id (Qm...) as a libp2p-key too', () => {
    const digest = Digest.decode(base58btc.baseDecode('QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'))
    const key = CID.createV1(0x72, digest).toString(base36)
    expect(hexOf(encodeContenthash('ipns://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4'))).toBe(hexOf(encodeContenthash(`ipns://${key}`)))
    expect(encodeContenthash(`ipns://${key}`).ok).toBe(true)
  })

  it('reads back as the address it was written from, for each scheme', () => {
    for (const address of [EIP_1577_SWARM.address, `ipns://${KEY}`, `ipfs://${CID.parse(EIP_1577_IPFS.address.slice(7)).toV1().toString()}`]) {
      const encoded = encodeContenthash(address)
      expect(encoded.ok).toBe(true)
      if (!encoded.ok) continue
      expect(encoded.address).toBe(address)
      expect(contenthashAddress(encoded.bytes)).toBe(address)
      expect(readContenthash(encoded.bytes)?.kind).not.toBe('unsupported')
    }
  })

  it('refuses every other type and form', () => {
    const folder = CID.parse(EIP_1577_IPFS.address.slice(7)).toV1().toString()
    const dagCbor = CID.createV1(0x71, CID.parse(folder).multihash).toString()
    const refused = [
      '', 'ipfs://', 'ipns://', 'bzz://', 'https://example.com', 'http://example.com/a', 'ar://abc', 'ipfs:' + folder, folder, 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      `ipfs://${folder}/index.html`, `ipfs://${folder}?x=1`, `ipfs://${folder}#a`, ` ipfs://${folder}`, `ipfs://${folder} `, `IPFS://${folder}`, `ipfs://${dagCbor}`, 'ipfs://not-a-cid', 'ipfs://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8',
      'ipns://example.com', 'ipns://app.uniswap.org', `ipns://${KEY}/path`, `ipns://${folder}`, `ipns://${KEY.slice(0, -2)}`, 'ipns://12D3Koo',
      'bzz://abcd', `bzz://${'a'.repeat(63)}`, `bzz://${'a'.repeat(65)}`, `bzz://${'a'.repeat(128)}`, `bzz://${'g'.repeat(64)}`, `bzz://${'a'.repeat(64)}/index.html`, `bzz://${'a'.repeat(64)}?x`, 'bzz://example.eth'
    ]
    for (const address of refused) expect(encodeContenthash(address).ok, JSON.stringify(address)).toBe(false)
  })
})

describe('contenthashAddress', () => {
  it('names no address for an empty record or a kind the browser does not write', () => {
    expect(contenthashAddress(new Uint8Array())).toBeNull()
    expect(contenthashAddress(new Uint8Array([0xe3]))).toBeNull()
    expect(contenthashAddress(new Uint8Array([0xb4, 0x24, 1]))).toBeNull()
  })
})
