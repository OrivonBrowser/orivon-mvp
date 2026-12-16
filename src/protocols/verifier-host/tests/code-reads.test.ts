// The check every read for a principal's code makes of its path before it asks anyone (`record-fetch.ts` makes it); the reads themselves, the
// partition they are made in and the limits they hold to are `record-fetch.test.ts`'s.

import { describe, expect, it } from 'vitest'
import { pathRefusal } from '../code-reads.js'

describe('the checks a read makes before it asks anyone', () => {
  it('accepts a path without dot segments, controls or a query', () => {
    expect(pathRefusal(undefined)).toBeUndefined()
    expect(pathRefusal('a/b.txt')).toBeUndefined()
    expect(pathRefusal('a/./b')).toMatch(/dot/)
    expect(pathRefusal('a\u0000b')).toMatch(/character/)
    expect(pathRefusal('a#b')).toMatch(/character/)
    expect(pathRefusal('x'.repeat(1025))).toMatch(/longer/)
  })
})
