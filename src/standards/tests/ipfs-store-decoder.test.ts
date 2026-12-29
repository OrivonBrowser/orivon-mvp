import { describe, expect, it } from 'vitest'
import { decodeIpfsStore } from '../decoders/ipfs-store.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const text = (value: string) => new TextEncoder().encode(value)

function add (count: number, name?: string): Uint8Array {
  const header = new Uint8Array(5)
  header[0] = 1
  new DataView(header.buffer).setUint32(1, count)
  return name === undefined ? header : Uint8Array.from([...header, ...text(name)])
}

const withCid = (action: number, cid: string) => Uint8Array.from([action, ...text(cid)])

describe('the ipfs-store decoder', () => {
  it('says how much an add keeps, in the size a person reads', () => {
    expect(decodeIpfsStore(add(1_200_000))).toBe('Keep 1.2 MB on this computer (IPFS)')
    expect(decodeIpfsStore(add(1))).toBe('Keep 1 byte on this computer (IPFS)')
    expect(decodeIpfsStore(add(812))).toBe('Keep 812 bytes on this computer (IPFS)')
    expect(decodeIpfsStore(add(45_000))).toBe('Keep 45.0 kB on this computer (IPFS)')
    expect(decodeIpfsStore(add(1_048_576))).toBe('Keep 1.0 MB on this computer (IPFS)')
    expect(decodeIpfsStore(add(999_950))).toBe('Keep 1.0 MB on this computer (IPFS)')
    expect(decodeIpfsStore(add(999_949))).toBe('Keep 999.9 kB on this computer (IPFS)')
  })

  it('names the file when the add has a name, shortened when it is long', () => {
    expect(decodeIpfsStore(add(2000, 'photo.png'))).toBe('Keep "photo.png" (2.0 kB) on this computer (IPFS)')
    expect(decodeIpfsStore(add(2000, 'n'.repeat(60)))).toBe(`Keep "${'n'.repeat(40)}..." (2.0 kB) on this computer (IPFS)`)
  })

  it('says what a pin keeps and an unpin stops keeping, with the content id shortened', () => {
    expect(decodeIpfsStore(withCid(2, CID))).toBe('Keep the files of bafybeig...5fbzdi on this computer (IPFS)')
    expect(decodeIpfsStore(withCid(3, CID))).toBe('Stop keeping the files of bafybeig...5fbzdi on this computer (IPFS)')
  })

  it('understands nothing it was not built for', () => {
    expect(decodeIpfsStore(new Uint8Array())).toBeNull()
    expect(decodeIpfsStore(Uint8Array.from([9]))).toBeNull()
    expect(decodeIpfsStore(Uint8Array.from([1, 0, 0]))).toBeNull()
    expect(decodeIpfsStore(withCid(2, 'not a content id'))).toBeNull()
    expect(decodeIpfsStore(Uint8Array.from([2, ...new Uint8Array(262_000).fill(98)]))).toBeNull()
    expect(decodeIpfsStore(withCid(3, `${CID}/../x`))).toBeNull()
  })

  it('refuses a name with a control character, spells one that draws as blank, and refuses one that is not text', () => {
    for (const name of ['a\nb', 'a\u0007b']) expect(decodeIpfsStore(add(10, name)), JSON.stringify(name)).toBeNull()
    expect(decodeIpfsStore(add(10, 'a\u202eb'))).toContain('"a\\u{202e}b"')
    expect(decodeIpfsStore(Uint8Array.from([...add(10), 0xff, 0xfe]))).toBeNull()
  })
})
