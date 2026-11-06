import { describe, expect, it } from 'vitest'
import { LIBRARIES_BLURB, librariesNotice, libraryFacts, removeLibraryWords, sizeWords } from '../library-words.js'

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

describe('the words that say what removing a shared copy does', () => {
  it('say a kept site keeps its own file, that the copy is kept again, and no longer that a removal costs a download and nothing else', () => {
    expect(LIBRARIES_BLURB).toContain('A Web3site you keep offline shares its file with it, so removing a copy takes nothing from that site')
    expect(LIBRARIES_BLURB).toContain('the space is freed once no kept site holds the file')
    expect(LIBRARIES_BLURB).toContain('The copy is kept again the next time a kept site loads')
    expect(LIBRARIES_BLURB).toContain('A site that is not kept downloads the library again')
    expect(LIBRARIES_BLURB).not.toContain('costs a download and nothing else')
  })

  it('put the same on the armed button, in a line that fits a button', () => {
    expect(removeLibraryWords(false)).toBe('Remove')
    expect(removeLibraryWords(true)).toBe('Press again: a kept site keeps its file')
    expect(removeLibraryWords(true).length).toBeLessThan(48)
  })
})

describe('the words that say the store cannot do its work', () => {
  it('say nothing while it can, or while the page was not told', () => {
    expect(librariesNotice({ blocked: false, full: false })).toBeUndefined()
    expect(librariesNotice(undefined)).toBeUndefined()
  })

  it('say a list that cannot be read is left as it is and nothing new is kept, and never that there is nothing here', () => {
    const notice = librariesNotice({ blocked: true, full: true })
    expect(notice?.title).toBe('The list of libraries cannot be read')
    expect(notice?.text).toContain('leaves that file and the copies beside it as they are')
    expect(notice?.text).toContain('keeps no new library')
    expect(`${notice?.title ?? ''} ${notice?.text ?? ''}`).not.toContain('Nothing here')
  })

  it('say a full store keeps nothing new until one is removed', () => {
    const notice = librariesNotice({ blocked: false, full: true })
    expect(notice?.title).toBe('The libraries are full')
    expect(notice?.text).toContain('No new library is kept until one is removed')
  })
})
