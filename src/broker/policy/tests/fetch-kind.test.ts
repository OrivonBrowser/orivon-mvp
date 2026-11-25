import { describe, expect, it } from 'vitest'
import { decideGrantRequest, isCapabilityKind } from '../request-grant.js'
import { patternSetFromCapabilities } from '../manifest-patterns.js'
import { widensAuthority } from '../update.js'
import type { Manifest } from '../../../contracts/index.js'

// The fetch kind is presence-only: `capabilities.fetch` is the declaration, and a grant carries no patterns.

const manifestWith = (declared: boolean): Manifest => ({
  orivonApiVersion: 0, id: 'app.test.fetch', name: 'fetch', version: '1.0.0', entry: 'index.html',
  capabilities: declared ? { fetch: {} } : {}
})

describe('the fetch kind', () => {
  it('is a capability kind, so app.requestGrant and a persisted grant may name it', () => {
    expect(isCapabilityKind('fetch')).toBe(true)
  })

  it('patternSetFromCapabilities sets it with no patterns when declared, and not otherwise', () => {
    expect(patternSetFromCapabilities({ fetch: {} })).toEqual({ fetch: [] })
    expect(patternSetFromCapabilities({})).toEqual({})
  })

  it('an update that newly declares it widens authority; the same declaration does not', () => {
    const declared = patternSetFromCapabilities({ fetch: {} })
    expect(widensAuthority({}, declared)).toBe(true)
    expect(widensAuthority(declared, declared)).toBe(false)
    expect(widensAuthority(declared, {})).toBe(false)
  })

  it('app.requestGrant may ask for it when declared, never when not', () => {
    expect(decideGrantRequest(manifestWith(true), 'fetch', undefined)).toEqual({ allowed: true, patterns: [] })
    expect(decideGrantRequest(manifestWith(false), 'fetch', undefined)).toEqual({ allowed: false, patterns: [] })
  })

  it('a request that names patterns for it is refused: it carries none', () => {
    expect(decideGrantRequest(manifestWith(true), 'fetch', ['*'])).toEqual({ allowed: false, patterns: [] })
  })

  it('declaring another kind does not allow a request for it', () => {
    const manifest: Manifest = { ...manifestWith(false), capabilities: { secrets: {} } }
    expect(decideGrantRequest(manifest, 'fetch', undefined)).toEqual({ allowed: false, patterns: [] })
  })
})
