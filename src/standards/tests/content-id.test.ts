import { describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { canonicalContentId } from '../content-id.js'

const V1 = 'bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q'
const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

describe('canonicalContentId', () => {
  it('leaves a CIDv1 in base32 as it is', () => {
    expect(canonicalContentId(V1)).toBe(V1)
  })

  it('spells a CIDv0 as the CIDv1 of the same content', () => {
    const v1 = canonicalContentId(V0)
    expect(v1).toBe(CID.parse(V0).toV1().toString())
    expect(v1?.startsWith('bafy')).toBe(true)
    expect(canonicalContentId(v1!)).toBe(v1)
  })

  it('spells a base36 CIDv1 in base32', () => {
    const base36Form = CID.parse(V1).toString(base36)
    expect(base36Form.startsWith('k')).toBe(true)
    expect(canonicalContentId(base36Form)).toBe(V1)
  })

  it('refuses a text longer than any content id, without reading it', () => {
    const parse = vi.spyOn(CID, 'parse')
    expect(canonicalContentId(`k${'a'.repeat(100_000)}`)).toBeUndefined()
    expect(parse).not.toHaveBeenCalled()
    parse.mockRestore()
  })

  it('refuses an upper case base32 CID: the multibase prefix is its own letter', () => {
    expect(canonicalContentId(V1.toUpperCase())).toBeUndefined()
  })

  it('is undefined for anything that is no CID', () => {
    for (const text of ['', 'nonsense', 'ipfs://' + V1, `${V1}/index.html`, `${V1.slice(0, -4)}`, ' ' + V1]) {
      expect(canonicalContentId(text)).toBeUndefined()
    }
  })
})
