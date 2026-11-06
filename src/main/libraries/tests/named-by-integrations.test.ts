import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashesNamedByIntegrations } from '../named-by-integrations.js'

const A = 'a1'.repeat(32)
const B = 'b2'.repeat(32)
const C = 'c3'.repeat(32)

let userData = ''
let folder = ''
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'orivon-named-by-integrations-'))
  folder = join(userData, 'integrations')
  mkdirSync(folder)
})
afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

describe('the hashes the integrations\' records write', () => {
  it('names none when the profile has no integrations folder files', () => {
    expect(hashesNamedByIntegrations(userData)).toEqual(new Set())
    expect(hashesNamedByIntegrations(join(userData, 'nowhere'))).toEqual(new Set())
  })

  it('reads them from the text of both files and of their set-aside copies, whatever shape the text has', () => {
    writeFileSync(join(folder, 'installed.json'), `{"version":1,"entries":[{"id":"x#y","declaration":{"hash":"${A}"}}]}`)
    writeFileSync(join(folder, 'grants.json'), `{"version":7,"future":["sha256:${B.toUpperCase()}"]}`)
    writeFileSync(join(folder, 'grants.json.corrupt'), `not json at all ${C} and more`)
    expect(hashesNamedByIntegrations(userData)).toEqual(new Set([A, B, C]))
  })

  it('does not take a longer run of hexadecimal digits for a hash', () => {
    writeFileSync(join(folder, 'installed.json'), `{"digest":"${A}${B}"}`)
    expect(hashesNamedByIntegrations(userData)).toEqual(new Set())
  })

  it('cannot be told when a file is there and cannot be read, or is past the size read', () => {
    mkdirSync(join(folder, 'installed.json'))
    expect(hashesNamedByIntegrations(userData)).toBeUndefined()
    rmSync(join(folder, 'installed.json'), { recursive: true })
    writeFileSync(join(folder, 'grants.json'), ` ${'x'.repeat(9 * 1024 * 1024)}`)
    expect(hashesNamedByIntegrations(userData)).toBeUndefined()
  })
})
