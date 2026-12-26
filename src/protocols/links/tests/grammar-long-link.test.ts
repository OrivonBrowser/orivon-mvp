// A page chooses how long a link is and how often a parameter repeats: reading one takes time in proportion to its length.

import { describe, expect, it } from 'vitest'
import { linkSchemeFile } from '../../../standards/link-schemes/index.js'
import { readLink } from '../grammar.js'

const HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
const link = `magnet:?xt=urn:btih:${HASH}${'&tr=a'.repeat(100_000)}`

describe('a magnet link with a parameter repeated very often', () => {
  it('is read in a moment', () => {
    const began = performance.now()
    expect(readLink(link, linkSchemeFile('magnet')!, 'handed').ok).toBeDefined()
    expect(performance.now() - began).toBeLessThan(2000)
  }, 60_000)
})
