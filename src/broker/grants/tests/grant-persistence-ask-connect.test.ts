import { describe, expect, it } from 'vitest'
import { hydrateGrants } from '../grant-persistence.js'
import { memoryLedgerStorage } from '../../tests/index.test-helpers.js'
import { integrationPrincipal } from '../../policy/principal.js'
import type { Manifest } from '../../../contracts/index.js'

// An integration that declares `askConnect` gets back, after a restart, the addresses its person added at use, and nothing wider than the
// declaration plus those. A site, or an integration that does not ask, is restored as before.

const SITE = 'https://app.example'
const PRINCIPAL = integrationPrincipal('https://offer.example', 'node') as string
const DECLARED = ['*:*', 'localhost:1633']

function manifestOf (tcp: { connect?: readonly string[], askConnect?: true }): Manifest {
  return { orivonApiVersion: 0, id: 'fixture', name: 'Fixture', version: '1.0.0', entry: '', capabilities: { net: { tcp } } }
}

function restoredFor (origin: string, manifest: Manifest, persisted: readonly string[]): readonly string[] | undefined {
  const storage = memoryLedgerStorage()
  storage.grants.set(origin, { 'tcp.connect': { patterns: persisted, grantedAt: 1000 } })
  return hydrateGrants(storage, origin, manifest, () => 'fresh-id').get('tcp.connect')?.patterns
}

describe('hydrateGrants for an integration that asks at use', () => {
  const askable = manifestOf({ connect: DECLARED, askConnect: true })

  it('restores what the declaration names and the addresses added at use', () => {
    expect(restoredFor(PRINCIPAL, askable, [...DECLARED, '192.168.1.5:1633'])).toEqual([...DECLARED, '192.168.1.5:1633'])
  })

  it('restores the declared patterns alone as before', () => {
    expect(restoredFor(PRINCIPAL, askable, DECLARED)).toEqual(DECLARED)
  })

  it('drops a wide pattern the declaration no longer names and keeps the added address', () => {
    const narrowed = manifestOf({ connect: ['localhost:1633'], askConnect: true })
    expect(restoredFor(PRINCIPAL, narrowed, [...DECLARED, '192.168.1.5:1633'])).toEqual(['localhost:1633', '192.168.1.5:1633'])
  })

  it('restores nothing from a list that holds only a pattern of another shape', () => {
    expect(restoredFor(PRINCIPAL, manifestOf({ connect: ['localhost:1633'], askConnect: true }), ['*:*'])).toBeUndefined()
  })

  it('restores no added address once the declaration stops asking', () => {
    expect(restoredFor(PRINCIPAL, manifestOf({ connect: DECLARED }), [...DECLARED, '192.168.1.5:1633'])).toBeUndefined()
  })
})

describe('hydrateGrants for a site', () => {
  it('never restores an address outside what the manifest declares, whatever the manifest says of askConnect', () => {
    expect(restoredFor(SITE, manifestOf({ connect: DECLARED, askConnect: true }), [...DECLARED, '192.168.1.5:1633'])).toBeUndefined()
    expect(restoredFor(SITE, manifestOf({ connect: DECLARED, askConnect: true }), DECLARED)).toEqual(DECLARED)
  })
})
