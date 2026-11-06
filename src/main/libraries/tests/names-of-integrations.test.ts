import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

describe('what the integrations\' records name', () => {
  it('names none when the profile has no integrations folder, or no file in it', () => {
    expect(namesOfIntegrations(userData)?.hashes.size).toBe(0)
    expect(namesOfIntegrations(join(userData, 'nowhere'))?.hashes.size).toBe(0)
  })

  it('reads the text of both files and of every copy of either set aside, whatever shape the text has', () => {
    writeFileSync(join(folder, 'installed.json'), `{"version":1,"entries":[{"id":"x#y","declaration":{"hash":"${A}"}}]}`)
    writeFileSync(join(folder, 'grants.json'), `{"version":7,"future":["sha256:${B.toUpperCase()}"]}`)
    writeFileSync(join(folder, 'grants.json.corrupt'), `not json at all ${C} and more`)
    writeFileSync(join(folder, 'installed.json.corrupt-1793900000'), `{"hash":"${C}"}`)
    const names = namesOfIntegrations(userData)
    expect([...names?.hashes ?? []].sort()).toEqual([A, B, C].sort())
    expect(names?.blind).toBe(false)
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
