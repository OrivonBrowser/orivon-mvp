import { describe, expect, it } from 'vitest'
import { declaredIdOf, libraryRefOf, parseLibraryId } from '../library-ref.js'

const HASH = 'ab'.repeat(32)

describe('the id of a shared library', () => {
  it('splits into the name with its prefix and the version', () => {
    expect(parseLibraryId('lib.zk-groth16@1.2.0')).toEqual({ id: 'lib.zk-groth16', name: 'zk-groth16', version: '1.2.0' })
    expect(parseLibraryId('lib.sqlite3@3.46.0-beta.1')).toEqual({ id: 'lib.sqlite3', name: 'sqlite3', version: '3.46.0-beta.1' })
  })

  it.each(['zk@1.2.0', 'lib.zk', 'lib.zk@1.2', 'lib.Zk@1.2.0', 'lib.zk@01.2.0', 'lib.@1.0.0', 'lib.zk@1.2.0 ', `lib.${'a'.repeat(41)}@1.0.0`, ''])('does not read %j', (text) => {
    expect(parseLibraryId(text)).toBeNull()
  })

  it('is written back as the site declared it', () => {
    expect(declaredIdOf({ id: 'lib.zk-groth16', version: '1.2.0' })).toBe('lib.zk-groth16@1.2.0')
  })
})

describe('the copy a declaration names', () => {
  it('takes the id and the version from the declared id and the sha256 from the hash', () => {
    expect(libraryRefOf({ library: 'lib.sqlite3@3.46.0', hash: HASH })).toEqual({ id: 'lib.sqlite3', version: '3.46.0', sha256: HASH })
  })

  it('is null for a hash that is not 64 lower-case hexadecimal digits, or an id that is not one', () => {
    expect(libraryRefOf({ library: 'lib.sqlite3@3.46.0', hash: HASH.toUpperCase() })).toBeNull()
    expect(libraryRefOf({ library: 'lib.sqlite3@3.46.0', hash: 'ab' })).toBeNull()
    expect(libraryRefOf({ library: 'sqlite3', hash: HASH })).toBeNull()
  })
})
