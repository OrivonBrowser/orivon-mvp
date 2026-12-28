// capabilities.fetch (the orivon.fetch grant): `{}` declares it, as presence alone declares `secrets`. Anything else under
// `fetch` is refused rather than read as a looser or absent declaration.

import { describe, expect, it } from 'vitest'
import { parseManifest } from '../manifest.js'
import { patternSetFromCapabilities } from '../../../broker/policy/manifest-patterns.js'

function parse (fetch: unknown): ReturnType<typeof parseManifest> {
  return parseManifest(JSON.stringify({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: { fetch } }))
}

describe('capabilities.fetch', () => {
  it('accepts an empty object and turns it into the fetch kind, with no patterns', () => {
    const result = parse({})
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.capabilities.fetch).toEqual({})
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({ fetch: [] })
  })

  it('declares nothing when the key is absent', () => {
    const result = parseManifest(JSON.stringify({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {} }))
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.capabilities.fetch).toBeUndefined()
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({})
  })

  it.each([
    ['a bare true', true, /must be an object/],
    ['a bare false', false, /must be an object/],
    ['null', null, /must be an object/],
    ['a string', 'yes', /must be an object/],
    ['a number', 1, /must be an object/],
    ['an array', [], /must be an object/],
    ['a field', { hosts: ['*'] }, /unrecognised field/],
    ['a field that looks like a flag', { score: true }, /unrecognised field/]
  ])('refuses %s', (_name, fetch, message) => {
    const result = parse(fetch)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(message)
  })
})
