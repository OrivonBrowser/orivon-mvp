// capabilities.bare (provisional): `worker` names a pack folder ending in `/` and the entries of it that may be started.
// Anything that could step outside the pack, or name one file two ways, is refused rather than repaired.

import { describe, expect, it } from 'vitest'
import { patternSetFromCapabilities } from '../../../broker/policy/manifest-patterns.js'
import { parseManifest } from '../manifest.js'

const manifestWith = (bare: unknown): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: { bare }
})

function rejection (bare: unknown): string {
  const result = parseManifest(manifestWith(bare))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

const worker = (overrides: Record<string, unknown> = {}): unknown => ({ worker: { pack: 'workers/', entries: ['main.js'], ...overrides } })

describe('capabilities.bare', () => {
  it.each(['%', '?', '#'])('rejects a "%s" in the pack and in an entry, naming it', (character) => {
    expect(rejection(worker({ pack: `wor${character}kers/` }))).toContain(`.pack must not hold a "${character}"`)
    expect(rejection(worker({ entries: [`ma${character}in.js`] }))).toContain(`.entries[0] must not hold a "${character}"`)
  })

  it('accepts a pack folder and its entries and returns them unchanged', () => {
    const declared = { worker: { pack: 'native/workers/', entries: ['main.js', 'sub/helper.js'] } }
    const result = parseManifest(manifestWith(declared))
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.capabilities.bare).toEqual(declared)
  })

  it('maps to no kind: no ordinary consent offers or grants bare.worker, the origin decides it', () => {
    const result = parseManifest(manifestWith(worker()))
    if (!result.ok) throw new Error(result.reason)
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({})
  })

  it('declares no kind when bare is absent', () => {
    const result = parseManifest(JSON.stringify({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {} }))
    if (!result.ok) throw new Error(result.reason)
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({})
  })

  it.each([
    ['an empty object', {}],
    ['a bare true', true],
    ['an array', []],
    ['a worker that is not an object', { worker: 'workers/' }],
    ['an unknown bare field', { worker: { pack: 'workers/', entries: ['main.js'] }, runtime: 'other' }],
    ['an unknown worker field', worker({ env: {} })],
    ['no pack', { worker: { entries: ['main.js'] } }],
    ['no entries', { worker: { pack: 'workers/' } }]
  ])('rejects %s', (_name, bare) => {
    expect(rejection(bare)).toMatch(/bare/)
  })

  it.each([
    ['a pack that is not a string', worker({ pack: 5 })],
    ['a pack with no trailing slash', worker({ pack: 'workers' })],
    ['a pack that is the bundle root', worker({ pack: '/' })],
    ['an absolute pack', worker({ pack: '/workers/' })],
    ['a pack holding ..', worker({ pack: '../workers/' })],
    ['a pack that climbs out in the middle', worker({ pack: 'workers/../../out/' })],
    ['a pack with a backslash', worker({ pack: 'workers\\win/' })],
    ['a pack with a drive letter', worker({ pack: 'C:/workers/' })],
    ['a pack with a URL scheme', worker({ pack: 'https://example.com/workers/' })],
    ['a pack with two trailing slashes', worker({ pack: 'workers//' })],
    ['a pack with an empty segment', worker({ pack: 'a//b/' })],
    ['a pack with a dot segment', worker({ pack: './workers/' })],
    ['a pack with a control character', worker({ pack: 'work\u0000ers/' })]
  ])('rejects %s', (_name, bare) => {
    expect(rejection(bare)).toMatch(/bare\.worker\.pack/)
  })

  it.each([
    ['entries that are not an array', worker({ entries: 'main.js' })],
    ['an empty entries list', worker({ entries: [] })],
    ['an entry that is not a string', worker({ entries: [5] })],
    ['an absolute entry', worker({ entries: ['/main.js'] })],
    ['an entry holding ..', worker({ entries: ['../main.js'] })],
    ['an entry that climbs out in the middle', worker({ entries: ['a/../../main.js'] })],
    ['an entry with a backslash', worker({ entries: ['sub\\main.js'] })],
    ['an entry with a drive letter', worker({ entries: ['C:/main.js'] })],
    ['an entry with an empty segment', worker({ entries: ['a//main.js'] })],
    ['an entry with a NUL', worker({ entries: ['main\u0000.js'] })],
    ['an entry written twice', worker({ entries: ['main.js', 'main.js'] })],
    ['one entry too many', worker({ entries: Array.from({ length: 33 }, (_, index) => `w${String(index)}.js`) })]
  ])('rejects %s', (_name, bare) => {
    expect(rejection(bare)).toMatch(/bare\.worker\.entries/)
  })

  it('accepts as many entries as the cap allows', () => {
    const entries = Array.from({ length: 32 }, (_, index) => `w${String(index)}.js`)
    expect(parseManifest(manifestWith(worker({ entries }))).ok).toBe(true)
  })
})
