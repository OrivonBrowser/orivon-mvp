import { describe, expect, it } from 'vitest'
import { libraryFacts, sizeWords } from '../library-words.js'

const HASH = 'ab12'.padEnd(64, '0')

describe('the words around a shared library', () => {
  it('reads how many Web3sites use it, its size and the start of its hash', () => {
    expect(libraryFacts({ name: 'sqlite3', version: '3.46.0', sha256: HASH, bytes: 1_234_567, sites: 2 })).toBe('used by 2 Web3sites · 1.2 MB · sha256:ab12..')
    expect(libraryFacts({ name: 'sqlite3', version: '3.46.0', sha256: HASH, bytes: 800, sites: 1 })).toBe('used by 1 Web3site · 800 B · sha256:ab12..')
    expect(libraryFacts({ name: 'sqlite3', version: '3.46.0', sha256: HASH, bytes: 0, sites: 0 })).toBe('used by 0 Web3sites · 0 B · sha256:ab12..')
  })

  it('words a size in bytes, kilobytes or megabytes', () => {
    expect([0, 999, 1_000, 52_400, 999_999, 1_000_000, 64_000_000].map(sizeWords)).toEqual(['0 B', '999 B', '1 kB', '52 kB', '1000 kB', '1.0 MB', '64.0 MB'])
  })
})
