import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_MANIFEST_BYTES, verifyManifest } from '../update-manifest.js'
import { publicKeyBlocks, TRUSTED_UPDATE_KEYS } from '../update-signing-key.js'
import { listBytes, packageOf, testKey } from './signed-list.test-helpers.js'

const key = testKey()
const file = packageOf('orivon_1.2.0_amd64.deb', Buffer.from('package'))
const check = (bytes: Uint8Array, signature = key.sign(bytes)): ReturnType<typeof verifyManifest> => verifyManifest(bytes, `${signature}\n`, [key.publicPem])
const reasonOf = (result: ReturnType<typeof verifyManifest>): string => result.ok ? '' : result.reason

describe('verifyManifest', () => {
  it('answers the version and files of a list a trusted key signed', () => {
    expect(check(listBytes('1.2.0', [file]))).toEqual({ ok: true, version: '1.2.0', files: [file] })
  })

  it('accepts the signature of any of several keys', () => {
    const bytes = listBytes('1.2.0', [file])
    expect(verifyManifest(bytes, key.sign(bytes), [testKey().publicPem, key.publicPem]).ok).toBe(true)
  })

  it('refuses another key, and bytes changed after signing', () => {
    const bytes = listBytes('1.2.0', [file])
    expect(reasonOf(check(bytes, testKey().sign(bytes)))).toMatch(/does not match any trusted key/)
    expect(reasonOf(check(listBytes('1.2.1', [file]), key.sign(bytes)))).toMatch(/does not match any trusted key/)
  })

  it('checks the signature before it reads the bytes', () => {
    expect(reasonOf(check(Buffer.from('not json'), testKey().sign(Buffer.from('not json'))))).toMatch(/trusted key/)
    expect(reasonOf(check(Buffer.from('not json')))).toMatch(/not JSON/)
  })

  it('refuses a list or a signature past its cap', () => {
    const big = listBytes('1.2.0', [file], { padding: 'x'.repeat(MAX_MANIFEST_BYTES) })
    expect(reasonOf(check(big))).toMatch(/too large/)
    expect(reasonOf(verifyManifest(listBytes('1.2.0', [file]), 'A'.repeat(2000), [key.publicPem]))).toMatch(/signature is too large/)
  })

  it.each(['v1.2.0', '1.2', '1.2.0-rc.1', '01.2.0', '1.2.0+build', ''])('refuses the version "%s"', (version) => {
    expect(reasonOf(check(listBytes(version, [file])))).toMatch(/version/)
  })

  it.each([
    ['a path as a name', { ...file, name: '../orivon.deb' }],
    ['a size of zero', { ...file, size: 0 }],
    ['a size past two gigabytes', { ...file, size: 3 * 1024 ** 3 }],
    ['an upper-case hash', { ...file, sha256: file.sha256.toUpperCase() }]
  ])('refuses %s', (_what, bad) => {
    expect(check(listBytes('1.2.0', [bad])).ok).toBe(false)
  })

  it('refuses a name listed twice, an empty list and another format', () => {
    expect(reasonOf(check(listBytes('1.2.0', [file, file])))).toMatch(/twice/)
    expect(reasonOf(check(listBytes('1.2.0', [])))).toMatch(/no files/)
    expect(reasonOf(check(listBytes('1.2.0', [file], { format: 'orivon-update/2' })))).toMatch(/format/)
  })
})

describe('TRUSTED_UPDATE_KEYS', () => {
  it('holds every block of build/update-signing-key.pub.pem', () => {
    const text = readFileSync(join(process.cwd(), 'build', 'update-signing-key.pub.pem'), 'utf8')
    expect(TRUSTED_UPDATE_KEYS.length).toBeGreaterThan(0)
    expect(TRUSTED_UPDATE_KEYS).toEqual(publicKeyBlocks(text))
  })

  it('reads several blocks', () => {
    expect(publicKeyBlocks(`${testKey().publicPem}\n${testKey().publicPem}`)).toHaveLength(2)
  })
})
