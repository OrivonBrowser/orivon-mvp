// The address of a kept copy and its space: a name is random, never a content id's spelling, and says nothing of the folder or the site; the space is the same for one name and another's for any other.
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SPACE, canonicalCid } from '../../node/read.js'
import { KEPT_NAME, KEPT_SCHEME, isKeptName, keptAddressOf, keptSpaceOf, newKeptName } from '../kept-address.js'

afterEach(() => { vi.restoreAllMocks() })

const A = 'a'.repeat(26)
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

describe('a kept copy\'s name', () => {
  it('is 26 lower-case base32 characters, and two are never alike', () => {
    const names = Array.from({ length: 200 }, () => newKeptName())
    for (const name of names) {
      expect(name).toMatch(KEPT_NAME)
      expect(isKeptName(name)).toBe(true)
    }
    expect(new Set(names).size).toBe(names.length)
  })

  it('is never the spelling of a content id, whatever the random bits are', () => {
    // Every first letter a draw can begin with is tried: the letter a base32 content id begins with is drawn again, and the rest are no content id's spelling.
    const letters = 'abcdefghijklmnopqrstuvwxyz234567'
    for (const first of letters) {
      const bytes = Uint8Array.from({ length: 16 }, (_, at) => at === 0 ? letters.indexOf(first) << 3 : 0)
      vi.spyOn(crypto, 'getRandomValues').mockImplementationOnce(<T extends ArrayBufferView | null>(array: T): T => { (array as unknown as Uint8Array).set(bytes); return array })
      const name = newKeptName()
      expect(name.startsWith('b'), `a draw beginning ${first}`).toBe(false)
      expect(canonicalCid(name), `a draw beginning ${first}`).toBeUndefined()
    }
    expect(canonicalCid(CID)).toBe(CID)
  })

  it('draws again past a name that begins as a content id does, and takes the next', () => {
    const draws = [Uint8Array.from({ length: 16 }, (_, at) => at === 0 ? 1 << 3 : 0), Uint8Array.from({ length: 16 }, () => 0)]
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => { (array as unknown as Uint8Array).set(draws.shift() ?? new Uint8Array(16)); return array })
    expect(newKeptName()).toBe(A)
  })

  it('is told from text that is not one', () => {
    for (const text of ['', 'a', A.slice(1), `${A}a`, A.toUpperCase(), `${A.slice(1)}1`, `${A.slice(1)}-`, `${A.slice(1)}.`, CID, 'ipfs://x']) expect(isKeptName(text), text).toBe(false)
  })

  it('is spelled as an address with its own scheme', () => {
    expect(KEPT_SCHEME).toBe('ipfskept')
    expect(keptAddressOf(A)).toBe(`ipfskept://${A}`)
  })
})

describe('the space a copy is kept in', () => {
  it('is the SHA-256 of the name under the fixed prefix, as base64url without padding, in the shape of a space the browser stamps', async () => {
    const space = await keptSpaceOf(A)
    expect(space).toBe(createHash('sha256').update(`orivon-kept\n${A}`).digest('base64url'))
    expect(space).toMatch(SPACE)
    expect(space).toHaveLength(43)
  })

  it('is the same for one name every time and another\'s for any other', async () => {
    const other = 'b'.repeat(26)
    expect(await keptSpaceOf(A)).toBe(await keptSpaceOf(A))
    expect(await keptSpaceOf(other)).not.toBe(await keptSpaceOf(A))
    const spaces = await Promise.all(Array.from({ length: 50 }, async () => await keptSpaceOf(newKeptName())))
    expect(new Set(spaces).size).toBe(50)
  })

  it('is no hash of the name alone, so no content id or stamp of a site is one of these', async () => {
    expect(await keptSpaceOf(A)).not.toBe(createHash('sha256').update(A).digest('base64url'))
  })
})
