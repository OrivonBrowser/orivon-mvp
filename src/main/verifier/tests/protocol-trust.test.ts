import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createProtocolScopes } from '../../../integrations/protocol-scopes.js'
import { builtIn, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import { sourceCapNote } from '../../../trust/website-level.js'
import { sourceCapFrom } from '../../browsing/site-trust.js'
import { protocolRowsOf, scopedIdentityOf } from '../protocol-trust.js'
import { claimSchemesFrom, followSchemeClaims, rowSourcesOf } from '../scheme-claims.js'
import { sourceLevelOf } from '../source-level.js'

const BUNDLE = `sha256:${'a'.repeat(64)}`
const protocol = (id: string): Integration => ({ type: 'protocol', id, name: id.toUpperCase(), schemes: ['mynet'] }) as Integration
const PRINCIPAL = 'integration:https://site.example#mynet'

const INSTALLED = [...seeded(installed(protocol('mynet'), 'mynet'))].map((entry) => ({ ...entry, principal: PRINCIPAL }) as IntegrationEntry)
const BUILT_IN = [...seeded(builtIn('mynet', 'protocol', 'mynet'))]
const grantOf = (principal: string): IntegrationGrant | undefined => principal === PRINCIPAL
  ? { principal, declarationId: 'mynet', declarationHash: 'c'.repeat(64), bundleHash: BUNDLE, type: 'protocol' } as unknown as IntegrationGrant
  : undefined

function claimed (entries: readonly IntegrationEntry[]) {
  const source = { entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} }
  const following = claimSchemesFrom([source])
  const handle = ADDRESSES.claimedSchemes()[0]?.by.row as string
  return { sources: [source], handle, following }
}

describe('what a claimed scheme\'s integration is filed under', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('is the id of its row for a built-in row that runs no bundle, and the bundle its install pinned for an installed one', () => {
    const builtInRow = claimed(BUILT_IN)
    expect(protocolRowsOf(builtInRow.sources, grantOf)(builtInRow.handle)).toEqual({ identity: { kind: 'builtin', rowId: 'builtin:mynet' } })
    ADDRESSES.claimSchemes([])
    const installedRow = claimed(INSTALLED)
    expect(protocolRowsOf(installedRow.sources, grantOf)(installedRow.handle)).toEqual({ identity: { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' } })
  })

  it('names no identity for an installed row the install left no grant for, and no row for a handle nobody claims', () => {
    const { sources, handle } = claimed(INSTALLED)
    expect(protocolRowsOf(sources, () => undefined)(handle)).toEqual({ identity: undefined })
    expect(protocolRowsOf(sources, grantOf)('p000000000000')).toBeUndefined()
  })

  it('is the integration that reads it for the handle of a row a protocol brought, so a page loaded through the row is rated as the integration is, and nothing once that integration is off', () => {
    const declaration = { type: 'protocol', id: 'mynet', name: 'MYNET', schemes: ['mynet'], loadRows: [{ record: 'arw', place: 'late', mode: 'on', note: 'read by the integration' }] } as unknown as Integration
    const entries = [...seeded(installed(declaration, 'mynet'), installed(declaration, 'arw', { row: { record: 'arw' } }))].map((entry) => ({ ...entry, principal: PRINCIPAL }) as IntegrationEntry)
    const source = { entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} }
    const [row] = rowSourcesOf(source)
    expect(row?.handle).toMatch(/^p[0-9a-f]{31}$/)
    expect(protocolRowsOf([source], grantOf)(row?.handle as string)).toEqual({ identity: { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' } })
    const off = { ...source, entries: () => entries.map((entry) => entry.type === 'protocol' ? { ...entry, state: 'off' as const } : entry) }
    expect(protocolRowsOf([off], grantOf)(row?.handle as string)).toBeUndefined()
  })
})

describe('the integration of a scope a site serves its scheme with on the fly', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })
  const ORIGIN = 'https://hello.mynet.orivon'
  const SITE_ORIGIN = 'https://site.example'
  const DECLARATION_HASH = 'c'.repeat(64)

  /** One scope of `mynet` for the declaration `mynet` of the site, claimed in the address table, and the on-the-fly service that runs it from `bundle`. */
  function scoped (prepared = true) {
    const scopes = createProtocolScopes({ token: () => 'token'.padEnd(22, '0'), handle: () => 's000000000001' })
    const source = { entries: () => [] as readonly IntegrationEntry[], revocationOf: () => undefined, onChange: () => () => {} }
    followSchemeClaims([source], ADDRESSES, () => {}, scopes)
    scopes.open({ origin: SITE_ORIGIN, declarationId: 'mynet', name: 'MYNET', scheme: 'mynet', followsNames: false, site: 'site.example' }, 7)
    const onTheFly = {
      runningOf: vi.fn(() => ({ origin: SITE_ORIGIN, declarationHash: DECLARATION_HASH, name: 'MYNET', code: 'PROTOCOL_0_1' })),
      hostSpecOf: vi.fn(() => prepared ? { source: { bundleHash: BUNDLE } } as never : null)
    }
    const handle = ADDRESSES.claimedSchemes()[0]?.by.row as string
    return { scopes, onTheFly, handle, sources: [source], identityOf: scopedIdentityOf(scopes, onTheFly) }
  }

  it('is filed under the bundle its host was prepared from, as an installed copy of the declaration is', () => {
    const { identityOf, handle } = scoped()
    expect(identityOf(handle)).toEqual({ kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' })
    ADDRESSES.claimSchemes([])
    const installedRow = claimed(INSTALLED)
    const installedId = protocolRowsOf(installedRow.sources, grantOf)(installedRow.handle)?.identity
    expect(integrationIdOf(identityOf(handle)!)).toBe(integrationIdOf(installedId!))
  })

  it('is filed under nothing when no host is prepared, the handle is no scope\'s or nothing runs on the fly, so that it counts as unrated', () => {
    expect(scoped(false).identityOf(ADDRESSES.claimedSchemes()[0]?.by.row as string)).toBeUndefined()
    const { identityOf, onTheFly, scopes, handle } = scoped()
    expect(identityOf('s999999999999')).toBeUndefined()
    expect(scopedIdentityOf(scopes, undefined)(handle)).toBeUndefined()
    onTheFly.runningOf.mockReturnValueOnce(undefined as never)
    expect(identityOf(handle)).toBeUndefined()
  })

  it('is what protocolRowsOf names for the scope\'s handle, and nothing is named for it without the on-the-fly service', () => {
    const { sources, handle, identityOf } = scoped()
    expect(protocolRowsOf(sources, () => undefined, identityOf)(handle)).toEqual({ identity: { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' } })
    expect(protocolRowsOf(sources, () => undefined)(handle)).toEqual({ identity: undefined })
  })

  it('gives a page the same level and the same note as an installed row of the declaration does, for each verdict the providers can give', async () => {
    const verdicts = [undefined, { level: 3, by: 'Attila' }, { level: 4, by: 'Attila' }] as const
    const outcome = async (rowOf: ReturnType<typeof protocolRowsOf>, handle: string, settled: { level: number, by: string } | undefined) => {
      const scores = { integrationFor: async () => ({}) as never, integrationKnown: () => settled as never, integrationPending: () => false }
      const rating = await sourceLevelOf({ integrations: undefined }, scores, rowOf)(handle, 10)
      const cap = sourceCapFrom('MYNET', rating)
      return { level: cap.level, note: sourceCapNote(cap) }
    }
    const results: Array<[unknown, unknown]> = []
    for (const settled of verdicts) {
      const onTheFly = scoped()
      const fly = await outcome(protocolRowsOf(onTheFly.sources, () => undefined, onTheFly.identityOf), onTheFly.handle, settled)
      ADDRESSES.claimSchemes([])
      const installedRow = claimed(INSTALLED)
      results.push([fly, await outcome(protocolRowsOf(installedRow.sources, grantOf), installedRow.handle, settled)])
      ADDRESSES.claimSchemes([])
    }
    for (const [fly, installedOutcome] of results) expect(fly).toEqual(installedOutcome)
    expect(results.map(([fly]) => (fly as { level: number }).level)).toEqual([2, 3, 4])
  })
})
