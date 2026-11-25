// capabilities.integrations and capabilities.install: `{ "list": true }` declares integrations.list and `{ "id": true }` declares install.id,
// as `{ "score": true }` declares trust.score. Anything else under either is refused rather than read as a looser or absent declaration.

import { describe, expect, it } from 'vitest'
import { parseManifest } from '../manifest.js'
import { patternSetFromCapabilities } from '../../../broker/policy/manifest-patterns.js'

function parse (capabilities: unknown): ReturnType<typeof parseManifest> {
  return parseManifest(JSON.stringify({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities }))
}

describe('capabilities.integrations', () => {
  it('accepts { list: true } and turns it into the integrations.list kind', () => {
    const result = parse({ integrations: { list: true } })
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.capabilities.integrations).toEqual({ list: true })
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({ 'integrations.list': [] })
  })

  it('accepts an empty object, which declares nothing', () => {
    const result = parse({ integrations: {} })
    if (!result.ok) throw new Error(result.reason)
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({})
  })

  it.each([
    ['false', { list: false }, /integrations\.list must be true/],
    ['a string', { list: 'yes' }, /integrations\.list must be true/],
    ['an unknown field', { list: true, install: true }, /unrecognised field/],
    ['an array', [], /must be an object/],
    ['a bare true', true, /must be an object/]
  ])('refuses %s', (_name, integrations, message) => {
    const result = parse({ integrations })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(message)
  })
})

describe('capabilities.install', () => {
  it('accepts { id: true } and turns it into the install.id kind', () => {
    const result = parse({ install: { id: true } })
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.capabilities.install).toEqual({ id: true })
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({ 'install.id': [] })
  })

  it('accepts an empty object, which declares nothing', () => {
    const result = parse({ install: {} })
    if (!result.ok) throw new Error(result.reason)
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({})
  })

  it.each([
    ['false', { id: false }, /install\.id must be true/],
    ['a number', { id: 1 }, /install\.id must be true/],
    ['an unknown field', { id: true, uuid: true }, /unrecognised field/],
    ['null', null, /must be an object/],
    ['a bare true', true, /must be an object/]
  ])('refuses %s', (_name, install, message) => {
    const result = parse({ install })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(message)
  })
})

describe('both kinds together', () => {
  it('are declared apart from each other and from the rest of the block', () => {
    const result = parse({ integrations: { list: true }, install: { id: true }, trust: { score: true } })
    if (!result.ok) throw new Error(result.reason)
    expect(patternSetFromCapabilities(result.manifest.capabilities)).toEqual({ 'integrations.list': [], 'install.id': [], 'trust.score': [] })
  })
})
