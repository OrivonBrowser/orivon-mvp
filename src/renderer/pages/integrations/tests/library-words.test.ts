import { describe, expect, it } from 'vitest'
import { LIBRARIES_BLURB, UNUSABLE_WORDS, isEmptyStore, librariesNotice, libraryFacts, removeLibraryWords, removedUnlistedWords, sizeWords, unlistedWords } from '../library-words.js'
import type { LibrariesStatus } from '../library-words.js'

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

const OPEN: LibrariesStatus = { blocked: false, full: null, unlisted: { count: 0, bytes: 0 } }

describe('the words that mark a copy that cannot be used', () => {
  it('say the copy is damaged or missing, that no Web3site uses it, and the two ways on', () => {
    for (const part of ['damaged or missing', 'no Web3site uses it', 'A kept Web3site that loads this library with a good copy of its own puts it back', 'remove it']) expect(UNUSABLE_WORDS).toContain(part)
  })
})

describe('the words that say the store cannot do its work', () => {
  it('say nothing while it can, or while the page was not told', () => {
    expect(librariesNotice(OPEN)).toBeUndefined()
    expect(librariesNotice(undefined)).toBeUndefined()
  })

  it('say a list that cannot be read is left as it is and nothing new is kept, never that there is nothing here, and what the person can do', () => {
    const notice = librariesNotice({ ...OPEN, blocked: true, full: 'count' })
    expect(notice?.title).toBe('The list of libraries cannot be read')
    expect(notice?.text).toContain('leaves that file and the copies beside it as they are')
    expect(notice?.text).toContain('keeps no new library')
    expect(notice?.text).toContain('close Orivon and mend that file or move it out of the folder: the copies stay either way')
    expect(`${notice?.title ?? ''} ${notice?.text ?? ''}`).not.toContain('Nothing here')
  })

  it('say a store full of copies keeps nothing new until one is removed from the list', () => {
    const notice = librariesNotice({ ...OPEN, full: 'count' })
    expect(notice?.title).toBe('The libraries are full')
    expect(notice?.text).toContain('no new library is kept until one is removed from the list below')
  })

  it('say a full list that removing a copy frees little of it, and the one way out, which is outside this window', () => {
    const notice = librariesNotice({ ...OPEN, full: 'size' })
    expect(notice?.title).toBe('The list of libraries is full')
    expect(notice?.text).toContain('nearly as large as this version of Orivon reads')
    expect(notice?.text).toContain('Removing a library below frees little of it')
    expect(notice?.text).toContain('nothing in this window empties the rest')
    expect(notice?.text).toContain('close Orivon, move index.json out of the libraries folder of the profile and start it again')
    expect(notice?.text).not.toContain('until one is removed')
  })
})

describe('the words that say copies lie in the folder that the list does not show', () => {
  it('say nothing when there are none, when the list cannot be read, or while the page was not told', () => {
    expect(unlistedWords(OPEN)).toBeUndefined()
    expect(unlistedWords(undefined)).toBeUndefined()
    expect(unlistedWords({ ...OPEN, blocked: true, unlisted: { count: 4, bytes: 4000 } })).toBeUndefined()
  })

  it('give their count and size, say what removing them does, and put it on a button that asks again', () => {
    const words = unlistedWords({ ...OPEN, unlisted: { count: 3, bytes: 2_500_000 } })
    expect(words?.title).toBe('3 copies are in the folder and not in the list')
    expect(words?.text).toContain('They take 2.5 MB')
    expect(words?.text).toContain('could not be sure that nothing needs them')
    expect(words?.text).toContain('frees the space and cannot be undone')
    expect(words?.button(false)).toBe('Remove all 3')
    expect(words?.button(true)).toBe('Press again to remove 3')
  })

  it('say it of one copy in the singular', () => {
    const words = unlistedWords({ ...OPEN, unlisted: { count: 1, bytes: 800 } })
    expect(words?.title).toBe('One copy is in the folder and not in the list')
    expect(words?.text).toContain('It takes 800 B')
    expect(words?.button(false)).toBe('Remove it')
  })
})

describe('the words that say what Remove all did', () => {
  it('say how many copies went, in the singular too', () => {
    expect(removedUnlistedWords({ ok: true, removed: 3, failed: 0 })).toBe('Removed 3 copies that the list did not show.')
    expect(removedUnlistedWords({ ok: true, removed: 1, failed: 0 })).toBe('Removed 1 copy that the list did not show.')
  })

  it('say that none was left, when none was', () => {
    expect(removedUnlistedWords({ ok: true, removed: 0, failed: 0 })).toBe('No copy was left to remove.')
  })

  it('say how many stayed and what to do about it, whether some or all of them stayed', () => {
    expect(removedUnlistedWords({ ok: true, removed: 2, failed: 1 })).toBe('Removed 2 of 3 copies. 1 could not be removed: check that no other program is using it, then press the button again.')
    expect(removedUnlistedWords({ ok: true, removed: 0, failed: 1 })).toBe('The copy could not be removed: check that no other program is using it, then press the button again.')
    expect(removedUnlistedWords({ ok: true, removed: 0, failed: 4 })).toBe('None of the 4 copies could be removed: check that no other program is using them, then press the button again.')
  })

  it('say why nothing was removed when main refused', () => {
    expect(removedUnlistedWords({ ok: false, reason: 'wrong-state' })).toBe('The list of libraries cannot be read, so nothing was removed.')
    expect(removedUnlistedWords({ ok: false, reason: 'not-saved' })).toBe('Nothing was removed: the list could not be saved without these copies.')
    expect(removedUnlistedWords({ ok: false, reason: 'private-session' })).toBe('Nothing is removed in a private window.')
    expect(removedUnlistedWords({ ok: false, reason: 'unavailable' })).toBe('Nothing was removed.')
  })
})

describe('when the list says there is nothing here', () => {
  it('is when nothing is listed, nothing lies in the folder, and the store can do its work', () => {
    expect(isEmptyStore([], OPEN)).toBe(true)
    expect(isEmptyStore([], undefined)).toBe(true)
  })

  it('is never while a copy is listed, a copy lies in the folder, or the store cannot do its work', () => {
    const row = { name: 'a', version: '1', sha256: HASH, bytes: 1, sites: 1 }
    expect(isEmptyStore([row], OPEN)).toBe(false)
    expect(isEmptyStore([], { ...OPEN, unlisted: { count: 1, bytes: 1 } })).toBe(false)
    expect(isEmptyStore([], { ...OPEN, blocked: true })).toBe(false)
    expect(isEmptyStore([], { ...OPEN, full: 'size' })).toBe(false)
  })
})
