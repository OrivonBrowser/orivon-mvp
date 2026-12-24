import { describe, expect, it } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import type { Manifest } from '../../../contracts/index.js'
import { patternSetFromCapabilities } from '../manifest-patterns.js'
import { decideGrantRequest } from '../request-grant.js'
import { parseResourcePattern, resourceAllowance, resourceCovers, resourcesToPatterns } from '../resource-pattern.js'
import { widensAuthority } from '../update.js'

const SAFE = LIMITS.undeclaredResources

describe('resources patterns', () => {
  it('names only what is above its safe value, in one fixed order', () => {
    expect(resourcesToPatterns({ threads: 1000, openFiles: 200_000, programs: SAFE.programs, sharedMemoryBytes: 1 }))
      .toEqual(['openFiles:200000', 'threads:1000'])
    expect(resourcesToPatterns({ openFiles: SAFE.openFiles })).toEqual([])
  })

  it('reads nothing but its own canonical strings', () => {
    expect(parseResourcePattern('programs:65')).toEqual({ member: 'programs', count: 65 })
    for (const text of ['programs:64', 'programs:065', 'programs:1e9', 'programs', 'fans:900', 'programs:99999999999999999999', ' programs:65']) {
      expect(parseResourcePattern(text), text).toBeNull()
    }
  })

  it('answers the granted number, else the safe value', () => {
    expect(resourceAllowance(['openFiles:200000'], 'openFiles')).toBe(200_000)
    expect(resourceAllowance(['threads:1000'], 'openFiles')).toBe(SAFE.openFiles)
    expect(resourceAllowance(undefined, 'openFiles')).toBe(SAFE.openFiles)
  })

  it('covers a smaller number of the same member and nothing else', () => {
    expect(resourceCovers('threads:1000', 'threads:600')).toBe(true)
    expect(resourceCovers('threads:1000', 'threads:1001')).toBe(false)
    expect(resourceCovers('threads:1000', 'programs:100')).toBe(false)
  })
})

describe('a resources declaration as authority', () => {
  it('is absent when nothing is above its safe value', () => {
    expect(patternSetFromCapabilities({ resources: { threads: SAFE.threads } })).toEqual({})
    expect(patternSetFromCapabilities({ resources: {} })).toEqual({})
  })

  it('asks again for a larger number or a new member, not for a smaller one', () => {
    const granted = { resources: ['threads:1000'] }
    expect(widensAuthority(granted, { resources: ['threads:1100'] })).toBe(true)
    expect(widensAuthority(granted, { resources: ['threads:1000', 'programs:100'] })).toBe(true)
    expect(widensAuthority(granted, { resources: ['threads:600'] })).toBe(false)
  })

  it('leaves a host and port of the same spelling to the connect rules', () => {
    expect(widensAuthority({ 'tcp.connect': ['threads:6000'] }, { 'tcp.connect': ['threads:5000'] })).toBe(true)
  })

  it('may be requested up to what the manifest declares, in canonical strings', () => {
    const manifest = { capabilities: { resources: { openFiles: 200_000, threads: 1000 } } } as unknown as Manifest
    const ask = (patterns?: string[]): boolean => decideGrantRequest(manifest, 'resources', patterns).allowed
    expect(decideGrantRequest(manifest, 'resources', undefined).patterns).toEqual(['openFiles:200000', 'threads:1000'])
    expect(ask(['openFiles:150000'])).toBe(true)
    expect(ask(['openFiles:200001'])).toBe(false)
    expect(ask(['threads:1000', 'openFiles:150000'])).toBe(false)
    expect(ask(['threads:600', 'threads:700'])).toBe(false)
    expect(ask(['openFiles:50'])).toBe(false)
    expect(ask([])).toBe(false)
  })

  it('cannot be requested when the manifest declares nothing above the safe values', () => {
    const manifest = { capabilities: { resources: { threads: 100 } } } as unknown as Manifest
    expect(decideGrantRequest(manifest, 'resources', undefined).allowed).toBe(false)
  })
})
