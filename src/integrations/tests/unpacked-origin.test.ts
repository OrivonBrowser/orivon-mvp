import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { RESERVED_TOP_LEVEL_DOMAINS } from '../../protocols/reserved-names.js'
import { RESERVED_HOST, isReservedOrigin } from '../reserved-origin.js'
import { UNPACKED_HOST, isUnpackedHost, isUnpackedOrigin, slugOf, unpackedOrigin } from '../unpacked-origin.js'

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const slugFor = (path: string): string => slugOf(path, sha256(path))

describe('the slug of a folder', () => {
  it('is its lower-cased name, a hyphen, and the first eight hex digits of the hash of its real path', () => {
    const path = '/home/dev/My Integration'
    expect(slugFor(path)).toBe(`my-integration-${sha256(path).slice(0, 8)}`)
  })

  it('keeps only letters, digits and hyphens, with one hyphen for every run of anything else and none at either end', () => {
    expect(slugFor('/work/__My.App (v2)__')).toMatch(/^my-app-v2-[0-9a-f]{8}$/)
    expect(slugFor('/work/-lead--trail-')).toMatch(/^lead-trail-[0-9a-f]{8}$/)
  })

  it('takes the name from the last part of a Windows path as from a POSIX one, and ignores a trailing separator', () => {
    expect(slugOf('C:\\Users\\dev\\Trade Tools\\', 'ab'.repeat(32))).toBe('trade-tools-abababab')
    expect(slugOf('/home/dev/trade-tools/', 'ab'.repeat(32))).toBe('trade-tools-abababab')
  })

  it('names a folder of no usable letters by a fixed word, so the slug is still a label', () => {
    expect(slugOf('/work/\u00e9\u00e8\u00e0', 'cd'.repeat(32))).toBe('folder-cdcdcdcd')
    expect(slugOf('/', 'cd'.repeat(32))).toBe('folder-cdcdcdcd')
  })

  it('cuts a long name to 54 characters so the label is never over 63, and never ends the name on a hyphen', () => {
    const long = slugFor(`/work/${'a'.repeat(200)}`)
    expect(long).toHaveLength(63)
    const hyphenAtCut = slugFor(`/work/${'a'.repeat(53)}-${'b'.repeat(20)}`)
    expect(hyphenAtCut).toMatch(/^a{53}-[0-9a-f]{8}$/)
    expect(unpackedOrigin(long)).toBe(`https://${long}.${UNPACKED_HOST}`)
  })

  it('is the same for the same path, and differs for two folders of one name and for a folder that moved', () => {
    expect(slugFor('/a/app')).toBe(slugFor('/a/app'))
    expect(slugFor('/a/app')).not.toBe(slugFor('/b/app'))
    expect(slugFor('/a/app')).not.toBe(slugFor('/a/moved/app'))
  })

  it('takes a hash in either case, and refuses text that is not a sha256', () => {
    expect(slugOf('/a/app', 'AB'.repeat(32))).toBe('app-abababab')
    expect(() => slugOf('/a/app', 'ab')).toThrow(TypeError)
    expect(() => slugOf('/a/app', 'zz'.repeat(32))).toThrow(TypeError)
  })
})

describe('the origin of a folder', () => {
  it('is https, the slug, and the unpacked name', () => {
    expect(UNPACKED_HOST).toBe('unpacked.invalid')
    expect(unpackedOrigin(slugFor('/a/app'))).toBe(`https://app-${sha256('/a/app').slice(0, 8)}.unpacked.invalid`)
  })

  it('lies under a top-level domain no resolver may serve', () => {
    expect(RESERVED_TOP_LEVEL_DOMAINS.has(UNPACKED_HOST.split('.').pop() ?? '')).toBe(true)
  })

  it.each(['app', 'App-12345678', 'app-1234567', 'app-123456789', '-app-12345678', 'app--12345678', 'a.b-12345678', `${'a'.repeat(55)}-12345678`, '', 'app-1234567g'])('is not built from %j, which no folder has as its slug', (slug) => {
    expect(() => unpackedOrigin(slug)).toThrow(TypeError)
  })

  it('is told apart from a name under the unpacked host, in any spelling', () => {
    const origin = unpackedOrigin(slugFor('/a/app'))
    expect(isUnpackedOrigin(origin)).toBe(true)
    expect(isUnpackedOrigin(`${origin}/`)).toBe(true)
    expect(isUnpackedOrigin(origin.toUpperCase())).toBe(true)
    expect(isUnpackedOrigin(origin.replace('https://', 'https://user@').replace('.invalid', '.invalid.'))).toBe(true)
    expect(isUnpackedOrigin('https://deeper.app-12345678.unpacked.invalid')).toBe(true)
  })

  it('is not the unpacked name itself, a name the browser keeps for itself, a lookalike or anything that is not an origin', () => {
    expect(isUnpackedOrigin(`https://${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedOrigin(`https://app-12345678.${RESERVED_HOST}`)).toBe(false)
    expect(isUnpackedOrigin(`https://${RESERVED_HOST}`)).toBe(false)
    expect(isUnpackedOrigin('https://app-12345678.unpacked.invalid.example.com')).toBe(false)
    expect(isUnpackedOrigin('https://notunpacked.invalid')).toBe(false)
    expect(isUnpackedOrigin('https://app-12345678.unpacked.example')).toBe(false)
    expect(isUnpackedOrigin('app-12345678.unpacked.invalid')).toBe(false)
    expect(isUnpackedOrigin('')).toBe(false)
  })

  it('is never one the browser keeps for its own integrations, and the browser\'s names are never unpacked', () => {
    const origin = unpackedOrigin(slugFor('/a/app'))
    expect(isReservedOrigin(origin)).toBe(false)
    expect(isReservedOrigin(`https://${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedOrigin(`https://web3.${RESERVED_HOST}`)).toBe(false)
  })
})

describe('the host of a folder', () => {
  it('is the host unpackedOrigin makes, in either case and with a closing dot', () => {
    const host = new URL(unpackedOrigin(slugFor('/work/names-site'))).hostname
    expect(isUnpackedHost(host)).toBe(true)
    expect(isUnpackedHost(host.toUpperCase())).toBe(true)
    expect(isUnpackedHost(`${host}.`)).toBe(true)
  })

  it('is no host that only lies under the unpacked name', () => {
    expect(isUnpackedHost(UNPACKED_HOST)).toBe(false)
    expect(isUnpackedHost(`.${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedHost(`names-site.${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedHost(`a.names-site-0a1b2c3d.${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedHost(`names-site-0a1b2c3d.${UNPACKED_HOST}.example`)).toBe(false)
    expect(isUnpackedHost(`NAMES_SITE-0a1b2c3d.${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedHost(`${'a'.repeat(60)}-0a1b2c3d.${UNPACKED_HOST}`)).toBe(false)
    expect(isUnpackedHost('names-site-0a1b2c3d.unpacked.invalid.example.org')).toBe(false)
    expect(isUnpackedHost('names-site-0a1b2c3d.notunpacked.invalid')).toBe(false)
  })
})
