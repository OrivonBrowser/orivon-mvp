// A digest a record type spells its content as, read in its two spellings (hex, and the CID of the type's codec) without naming the type:
// the vectors are fixed values, built with the multiformats package alone, so a change of the reader cannot move them.

import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'
import { hexToBytes } from 'viem'
import { RECORD_TYPES } from '../record-types/index.js'
import { digestContentId, digestHexOf, digestHexOfContentId } from '../record-reading.js'

const KECCAK_256 = 0x1b
const RAW = 0x55
const DAG_PB = 0x70

const HEX = 'ab'.repeat(32)
const HEX_CID = 'bah5acgzavov2xk5lvov2xk5lvov2xk5lvov2xk5lvov2xk5lvov2xk5lvovq'
const ROOT_HEX = '03b80b08353b288c08b161fcf0e904eff3001c88006bcc7087290929197eb69f'
const ROOT_CID = 'bah5acgzaao4awcbvhmuiycfrmh6pb2ie57zqaheiabv4y4ehfeessgl6w2pq'
const SHA2_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

const keccak = (hex: string): Digest.Digest<typeof KECCAK_256, number> => Digest.create(KECCAK_256, hexToBytes(`0x${hex}`))

describe('digestHexOf', () => {
  it('is the digest in lower case hex, from the hex in either case and from the CID it is identified as', () => {
    expect(digestHexOf(HEX)).toBe(HEX)
    expect(digestHexOf(HEX.toUpperCase())).toBe(HEX)
    expect(digestHexOf(HEX_CID)).toBe(HEX)
    expect(digestHexOf(ROOT_CID)).toBe(ROOT_HEX)
  })

  it('reads a CID of any codec over that hash as the same digest', () => {
    for (const codec of [RAW, DAG_PB]) expect(digestHexOf(CID.createV1(codec, keccak(ROOT_HEX)).toString()), String(codec)).toBe(ROOT_HEX)
  })

  it('is undefined for a CID over another hash or of another length, and for text that is no digest', () => {
    const shorter = CID.createV1(RAW, Digest.create(KECCAK_256, hexToBytes(`0x${'ab'.repeat(20)}`))).toString()
    const empty = CID.createV1(RAW, Digest.create(KECCAK_256, new Uint8Array(0))).toString()
    for (const text of [SHA2_CID, V0, shorter, empty, '', 'not a cid', 'ab'.repeat(31), 'ab'.repeat(33), 'zz'.repeat(32), 'ab'.repeat(64), ` ${HEX}`, `${HEX} `, `${HEX}/`]) expect(digestHexOf(text), text).toBeUndefined()
  })
})

describe('digestHexOfContentId', () => {
  it('is the digest of a CID, and undefined for a CID over another hash', () => {
    expect(digestHexOfContentId(CID.parse(HEX_CID))).toBe(HEX)
    expect(digestHexOfContentId(CID.createV1(RAW, keccak(ROOT_HEX)))).toBe(ROOT_HEX)
    expect(digestHexOfContentId(CID.parse(SHA2_CID))).toBeUndefined()
    expect(digestHexOfContentId(CID.parse(V0))).toBeUndefined()
  })
})

describe('digestContentId', () => {
  it('is the CID the digest is identified as, from the hex in either case', () => {
    expect(digestContentId(HEX)).toBe(HEX_CID)
    expect(digestContentId(HEX.toUpperCase())).toBe(HEX_CID)
    expect(digestContentId(ROOT_HEX)).toBe(ROOT_CID)
  })

  it('is the inverse of digestHexOf for every digest', () => {
    for (const hex of [HEX, ROOT_HEX, '00'.repeat(32), 'ff'.repeat(32)]) expect(digestHexOf(digestContentId(hex))).toBe(hex)
  })

  it('throws for text that is not the hex of a digest, a CID included', () => {
    for (const text of ['', 'ab'.repeat(31), 'zz'.repeat(32), HEX_CID, SHA2_CID, `0x${HEX}`]) expect(() => digestContentId(text), text).toThrow()
  })
})

describe('the record types', () => {
  it('spell the content of exactly one type as a digest, so a digest names one type', () => {
    expect(RECORD_TYPES.filter((type) => type.content?.spelling === 'digest')).toHaveLength(1)
  })
})
