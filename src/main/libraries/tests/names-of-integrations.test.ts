import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GrantStore } from '../../integrations/grant-store.js'
import { RegistryStore } from '../../integrations/registry-store.js'
import { cryptoDeclaration, grantFor, installed, profile, seeded } from '../../integrations/tests/support.js'
import { namesOfIntegrations } from '../names-of-integrations.js'

const A = 'a1'.repeat(32)
const B = 'b2'.repeat(32)
const C = 'c3'.repeat(32)

let userData = ''
let folder = ''
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'orivon-names-of-integrations-'))
  folder = join(userData, 'integrations')
  mkdirSync(folder)
})
afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

/** A profile whose records are the ones the stores themselves wrote: a row and a grant that this build reads whole. */
function readableProfile (): { readonly dir: string, readonly rowHash: string, readonly grantHash: string } {
  const dir = profile()
  const rows = seeded(installed(cryptoDeclaration('monero'), 'XMR_0_1'))
  new RegistryStore(dir, { writable: true, log: () => {} }).save([], [...rows])
  const grant = grantFor(cryptoDeclaration('monero'))
  new GrantStore(dir, { writable: true, log: () => {} }).put(grant)
  return { dir, rowHash: rows[0]?.declarationHash ?? '', grantHash: grant.declarationHash }
}
const installedPath = (dir: string): string => join(dir, 'integrations', 'installed.json')
const grantsPath = (dir: string): string => join(dir, 'integrations', 'grants.json')
const changed = (path: string, change: (text: string) => string): void => { writeFileSync(path, change(readFileSync(path, 'utf8'))) }

describe('what the integrations\' records name', () => {
  it('names none when the profile has no integrations folder, or no file in it', () => {
    expect(namesOfIntegrations(userData)?.hashes.size).toBe(0)
    expect(namesOfIntegrations(join(userData, 'nowhere'))?.hashes.size).toBe(0)
  })

  it('names the hashes of the records this build reads whole, and is in no doubt about them', () => {
    const { dir, rowHash, grantHash } = readableProfile()
    const names = namesOfIntegrations(dir)
    expect(names?.hashes.has(rowHash)).toBe(true)
    expect(names?.hashes.has(grantHash)).toBe(true)
    expect(names?.blind).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  it.each([
    ['a row of installed.json this build cannot read', (dir: string) => { changed(installedPath(dir), (text) => text.replace('"entries":[', '"entries":[{"id":"x#future","type":"teleport","n":1.0},')) }],
    ['a key of a row that this build does not know', (dir: string) => { changed(installedPath(dir), (text) => text.replace('{"id"', '{"future":[1],"id"')) }],
    ['a member of installed.json that this build does not know', (dir: string) => { changed(installedPath(dir), (text) => text.replace(/\}$/, ',"future":1}')) }],
    ['a number kept in the list of rows', (dir: string) => { changed(installedPath(dir), (text) => text.replace('"entries":[', '"entries":[7,')) }],
    ['a record of grants.json this build cannot read', (dir: string) => { changed(grantsPath(dir), (text) => text.replace('"grants":[', '"grants":[{"principal":"integration:https://site.example#future","type":"teleport"},')) }],
    ['a key of a grant that this build does not know', (dir: string) => { changed(grantsPath(dir), (text) => text.replace('{"principal"', '{"future":[1],"principal"')) }],
    ['a member of grants.json that this build does not know', (dir: string) => { changed(grantsPath(dir), (text) => text.replace(/\}$/, ',"future":1}')) }],
    ['a file of another version', (dir: string) => { changed(grantsPath(dir), (text) => text.replace('"version":1', '"version":9')) }],
    ['a file that is not JSON', (dir: string) => { writeFileSync(installedPath(dir), '{ not json') }],
    ['a copy of either set aside', (dir: string) => { writeFileSync(join(dir, 'integrations', 'installed.json.corrupt'), '{}') }]
  ])('is in doubt about a profile with %s', (_name, change) => {
    const { dir } = readableProfile()
    change(dir)
    expect(namesOfIntegrations(dir)?.blind).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads the text of both files and of every copy of either set aside, whatever shape the text has', () => {
    writeFileSync(join(folder, 'installed.json'), `{"version":1,"entries":[{"id":"x#y","declaration":{"hash":"${A}"}}]}`)
    writeFileSync(join(folder, 'grants.json'), `{"version":7,"future":["sha256:${B.toUpperCase()}"]}`)
    writeFileSync(join(folder, 'grants.json.corrupt'), `not json at all ${C} and more`)
    writeFileSync(join(folder, 'installed.json.corrupt-1793900000'), `{"hash":"${C}"}`)
    const names = namesOfIntegrations(userData)
    expect([...names?.hashes ?? []].sort()).toEqual([A, B, C].sort())
    expect(names?.blind).toBe(true)
  })

  it('reads the forms another writer may use, and says when a value could encode a hash it cannot read', () => {
    const digest = Buffer.from(A, 'hex')
    writeFileSync(join(folder, 'installed.json'), JSON.stringify({ a: digest.toString('base64'), b: `1220${B}` }))
    expect(new Set(namesOfIntegrations(userData)?.hashes)).toEqual(new Set([A, B]))
    writeFileSync(join(folder, 'grants.json'), JSON.stringify({ unknown: 'z'.repeat(50) }))
    expect(namesOfIntegrations(userData)?.blind).toBe(true)
  })

  it('does not take a longer run of hexadecimal digits for a hash', () => {
    writeFileSync(join(folder, 'installed.json'), `{"digest":"${A}${B}"}`)
    expect(namesOfIntegrations(userData)?.hashes.size).toBe(0)
  })

  it('cannot be told when a file is there and cannot be read, is past the size read, or is UTF-16 without its mark', () => {
    mkdirSync(join(folder, 'installed.json'))
    expect(namesOfIntegrations(userData)).toBeUndefined()
    rmSync(join(folder, 'installed.json'), { recursive: true })
    writeFileSync(join(folder, 'grants.json'), ` ${'x'.repeat(9 * 1024 * 1024)}`)
    expect(namesOfIntegrations(userData)).toBeUndefined()
    writeFileSync(join(folder, 'grants.json'), Buffer.from(`{"hash":"${A}"}`, 'utf16le'))
    expect(namesOfIntegrations(userData)).toBeUndefined()
  })

  it('reads UTF-16 with its mark', () => {
    writeFileSync(join(folder, 'installed.json'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`{"hash":"${A}"}`, 'utf16le')]))
    expect(namesOfIntegrations(userData)?.hashes.has(A)).toBe(true)
  })
})
