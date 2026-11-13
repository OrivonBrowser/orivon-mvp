import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { WEB3_DECLARATION } from '../../../builtin-web3/declaration.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { protocolsSource } from '../../integrations/builtins/protocols.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createProtocolScopes } from '../../../integrations/protocol-scopes.js'
import { builtIn, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { sourceCapNote } from '../../../trust/website-level.js'
import { sourceCapFrom } from '../../browsing/site-trust.js'
import { createProtocolCap, protocolRowsOf, scopedIdentityOf } from '../protocol-trust.js'
import { claimSchemesFrom, followSchemeClaims } from '../scheme-claims.js'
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
  const handle = BUILTIN_ADDRESSES.claimedSchemes()[0]?.by.row as string
  return { sources: [source], handle, following }
}

describe('what a claimed scheme\'s integration is filed under', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  it('is the id of its row for a built-in row that runs no bundle, and the bundle its install pinned for an installed one', () => {
    const builtInRow = claimed(BUILT_IN)
    expect(protocolRowsOf(builtInRow.sources, grantOf)(builtInRow.handle)).toEqual({ identity: { kind: 'builtin', rowId: 'builtin:mynet' } })
    BUILTIN_ADDRESSES.claimSchemes([])
    const installedRow = claimed(INSTALLED)
    expect(protocolRowsOf(installedRow.sources, grantOf)(installedRow.handle)).toEqual({ identity: { kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' } })
  })

  it('names no identity for an installed row the install left no grant for, and no row for a handle nobody claims', () => {
    const { sources, handle } = claimed(INSTALLED)
    expect(protocolRowsOf(sources, () => undefined)(handle)).toEqual({ identity: undefined })
    expect(protocolRowsOf(sources, grantOf)('p000000000000')).toBeUndefined()
  })
})

describe('whether the integration of a claimed scheme lowers its pages', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })
  const ORIGIN = 'https://hello.mynet.orivon'

  const scoresOf = (settled: { level: number, by: string } | undefined, asking = false) => ({
    integrationFor: vi.fn(async () => ({}) as never),
    integrationKnown: vi.fn(() => settled as never),
    integrationPending: vi.fn(() => asking)
  })

  describe.each([['built in', BUILT_IN], ['installed', INSTALLED]] as const)('a row that is %s', (_how, entries) => {
    const capOf = (settled: { level: number, by: string } | undefined, asking = false) => {
      const { sources } = claimed(entries)
      const scores = scoresOf(settled, asking)
      return { cap: createProtocolCap(protocolRowsOf(sources, grantOf), scores), scores }
    }

    it.each([
      ['unjudged', undefined, false, true],
      ['judged Level 3', { level: 3, by: 'Attila' }, false, true],
      ['judged Web3', { level: 4, by: 'Attila' }, false, false],
      ['not answered by the first provider yet', undefined, true, true]
    ] as const)('binds the same for one that is %s', (_state, settled, asking, binds) => {
      expect(capOf(settled, asking).cap.bindsAt(ORIGIN)).toBe(binds)
    })

    it('binds while the first provider is asked and stops binding once it has said Web3', async () => {
      let settled: { level: number, by: string } | undefined
      let asking = true
      const { sources } = claimed(entries)
      const scores = { integrationFor: async () => ({}) as never, integrationKnown: () => settled as never, integrationPending: () => asking }
      const cap = createProtocolCap(protocolRowsOf(sources, grantOf), scores)
      expect(cap.bindsAt(ORIGIN)).toBe(true)
      await cap.settle(ORIGIN, 10)
      settled = { level: 4, by: 'Attila' }
      asking = false
      expect(cap.bindsAt(ORIGIN)).toBe(false)
    })

    it('asks the providers about the integration when settling, and about nothing else for another origin', async () => {
      const { cap, scores } = capOf(undefined)
      await cap.settle('https://vitalik.eth', 10)
      expect(scores.integrationFor).not.toHaveBeenCalled()
      await cap.settle(ORIGIN, 25)
      expect(scores.integrationFor).toHaveBeenCalledWith(expect.objectContaining({ kind: expect.stringMatching(/^(builtin|pinned)$/) }), 25)
    })
  })

  it('is undefined for an origin that is no page of a claimed scheme, a port, or a plain http one', () => {
    const { sources } = claimed(INSTALLED)
    const cap = createProtocolCap(protocolRowsOf(sources, grantOf), scoresOf(undefined))
    for (const origin of ['https://vitalik.eth', 'https://hello.unclaimed.orivon', 'https://hello.mynet.orivon:8443', 'http://hello.mynet.orivon', 'not an origin']) expect(cap.bindsAt(origin)).toBeUndefined()
  })

  describe('for a page served by the integration a handle names, which the scheme may no longer name', () => {
    const JUDGED = { kind: 'builtin', rowId: 'builtin:judged' } as const
    const UNJUDGED = { kind: 'builtin', rowId: 'builtin:unjudged' } as const
    const rows = (handle: string) => handle === 'pjudged00000' ? { identity: JUDGED } : handle === 'punjudged000' ? { identity: UNJUDGED } : undefined
    const scores = () => ({
      integrationFor: vi.fn(async () => ({}) as never),
      integrationKnown: vi.fn((identity: IntegrationIdentity) => identity.kind === 'builtin' && identity.rowId === 'builtin:judged' ? { level: 4, by: 'Attila' } as never : undefined),
      integrationPending: vi.fn(() => false)
    })
    const claim = (row: string): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row, name: 'Row' } }]) }
    afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

    it('binds for an unjudged integration though the scheme names a judged one now, and the other way round', () => {
      const cap = createProtocolCap(rows, scores())
      claim('pjudged00000')
      expect(cap.bindsAt(ORIGIN)).toBe(false)
      expect(cap.bindsAt(ORIGIN, 'punjudged000')).toBe(true)
      claim('punjudged000')
      expect(cap.bindsAt(ORIGIN)).toBe(true)
      expect(cap.bindsAt(ORIGIN, 'pjudged00000')).toBe(false)
    })

    it('binds for a handle no claim names any more, as for an integration nobody rates', () => {
      claim('pjudged00000')
      expect(createProtocolCap(rows, scores()).bindsAt(ORIGIN, 'pgone00000000')).toBe(true)
    })

    it('settles the rating of the integration the handle names, and says nothing for an origin no claimed scheme serves', async () => {
      const asked = scores()
      const cap = createProtocolCap(rows, asked)
      claim('pjudged00000')
      await cap.settle(ORIGIN, 40, 'punjudged000')
      expect(asked.integrationFor).toHaveBeenCalledWith(UNJUDGED, 40)
      expect(cap.bindsAt('https://vitalik.eth', 'pjudged00000')).toBeUndefined()
    })
  })

  it('binds when no scores are up, as for an unjudged integration', () => {
    const { sources } = claimed(INSTALLED)
    expect(createProtocolCap(protocolRowsOf(sources, grantOf), undefined).bindsAt(ORIGIN)).toBe(true)
  })
})

describe('the integration of a scope a site serves its scheme with on the fly', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })
  const ORIGIN = 'https://hello.mynet.orivon'
  const SITE_ORIGIN = 'https://site.example'
  const DECLARATION_HASH = 'c'.repeat(64)

  /** One scope of `mynet` for the declaration `mynet` of the site, claimed in the address table, and the on-the-fly service that runs it from `bundle`. */
  function scoped (prepared = true) {
    const scopes = createProtocolScopes({ token: () => 'token'.padEnd(22, '0'), handle: () => 's000000000001' })
    const source = { entries: () => [] as readonly IntegrationEntry[], revocationOf: () => undefined, onChange: () => () => {} }
    followSchemeClaims([source], BUILTIN_ADDRESSES, () => {}, scopes)
    scopes.open({ origin: SITE_ORIGIN, declarationId: 'mynet', name: 'MYNET', scheme: 'mynet', followsNames: false, site: 'site.example' }, 7)
    const onTheFly = {
      runningOf: vi.fn(() => ({ origin: SITE_ORIGIN, declarationHash: DECLARATION_HASH, name: 'MYNET', code: 'PROTOCOL_0_1' })),
      hostSpecOf: vi.fn(() => prepared ? { source: { bundleHash: BUNDLE } } as never : null)
    }
    const handle = BUILTIN_ADDRESSES.claimedSchemes()[0]?.by.row as string
    return { scopes, onTheFly, handle, sources: [source], identityOf: scopedIdentityOf(scopes, onTheFly) }
  }

  it('is filed under the bundle its host was prepared from, as an installed copy of the declaration is', () => {
    const { identityOf, handle } = scoped()
    expect(identityOf(handle)).toEqual({ kind: 'pinned', bundleHash: BUNDLE, declarationId: 'mynet' })
    BUILTIN_ADDRESSES.claimSchemes([])
    const installedRow = claimed(INSTALLED)
    const installedId = protocolRowsOf(installedRow.sources, grantOf)(installedRow.handle)?.identity
    expect(integrationIdOf(identityOf(handle)!)).toBe(integrationIdOf(installedId!))
  })

  it('is filed under nothing when no host is prepared, the handle is no scope\'s or nothing runs on the fly, so that it counts as unrated', () => {
    expect(scoped(false).identityOf(BUILTIN_ADDRESSES.claimedSchemes()[0]?.by.row as string)).toBeUndefined()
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
      const rating = await sourceLevelOf({ standards: undefined }, scores, rowOf)(handle, 10)
      const cap = sourceCapFrom('MYNET', rating)
      return { binds: createProtocolCap(rowOf, scores).bindsAt(ORIGIN), level: cap.level, note: sourceCapNote(cap) }
    }
    const results: Array<[unknown, unknown]> = []
    for (const settled of verdicts) {
      const onTheFly = scoped()
      const fly = await outcome(protocolRowsOf(onTheFly.sources, () => undefined, onTheFly.identityOf), onTheFly.handle, settled)
      BUILTIN_ADDRESSES.claimSchemes([])
      const installedRow = claimed(INSTALLED)
      results.push([fly, await outcome(protocolRowsOf(installedRow.sources, grantOf), installedRow.handle, settled)])
      BUILTIN_ADDRESSES.claimSchemes([])
    }
    for (const [fly, installedOutcome] of results) expect(fly).toEqual(installedOutcome)
    expect(results.map(([fly]) => (fly as { level: number }).level)).toEqual([2, 3, 4])
    expect(results.map(([fly]) => (fly as { binds: boolean }).binds)).toEqual([true, true, false])
  })
})

describe('the integration of the web3:// row Orivon ships', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  const WEB3_PRINCIPAL_OF_COPY = integrationPrincipal('https://site.example', WEB3_DECLARATION.id) as string
  const shippedWith = (bundleHash: string): IntegrationEntry[] => {
    const [row] = protocolsSource() as [NewBuiltIn]
    return [...seeded({ ...row, hosted: { ...(row.hosted as NonNullable<NewBuiltIn['hosted']>), bundleHash } })]
  }
  const copy = (): IntegrationEntry[] => [...seeded(installed(WEB3_DECLARATION, 'web3', { declarationHash: declarationHashOf(WEB3_DECLARATION) }))]
  const copyGrant = (bundleHash: string) => (principal: string): IntegrationGrant | undefined => principal === WEB3_PRINCIPAL_OF_COPY
    ? { principal, declarationId: 'web3', declarationHash: declarationHashOf(WEB3_DECLARATION), bundleHash, type: 'protocol' } as unknown as IntegrationGrant
    : undefined
  const identityOfHandle = (entries: readonly IntegrationEntry[], grantOf: (principal: string) => IntegrationGrant | undefined) => {
    const { sources, handle } = claimed(entries)
    const identity = protocolRowsOf(sources, grantOf)(handle)?.identity
    BUILTIN_ADDRESSES.claimSchemes([])
    return identity
  }

  it('is filed under the bundle the build pinned, the identity an installed copy of the same files has', () => {
    const shipped = identityOfHandle(shippedWith(BUNDLE), () => undefined)
    expect(shipped).toEqual({ kind: 'pinned', bundleHash: BUNDLE, declarationId: 'web3' })
    expect(identityOfHandle(copy(), copyGrant(BUNDLE))).toEqual(shipped)
    expect(integrationIdOf(shipped!)).toBe(`integration:${'a'.repeat(64)}#web3`)
  })

  it('is judged by one verdict with an installed copy of the same files, and a verdict on other files does not cover it', () => {
    const verdictOn = (id: string) => ({ integrationFor: async () => ({}) as never, integrationKnown: (identity: IntegrationIdentity) => (integrationIdOf(identity) === id ? { level: 4, by: 'Attila' } : undefined) as never, integrationPending: () => false })
    const binds = (entries: readonly IntegrationEntry[], grantOf: (principal: string) => IntegrationGrant | undefined, id: string): boolean | undefined => {
      const { sources } = claimed(entries)
      const bound = createProtocolCap(protocolRowsOf(sources, grantOf), verdictOn(id)).bindsAt('https://0xa1.web3.orivon')
      BUILTIN_ADDRESSES.claimSchemes([])
      return bound
    }
    const judged = `integration:${'a'.repeat(64)}#web3`
    expect(binds(shippedWith(BUNDLE), () => undefined, judged)).toBe(false)
    expect(binds(copy(), copyGrant(BUNDLE), judged)).toBe(false)
    expect(binds(shippedWith(`sha256:${'b'.repeat(64)}`), () => undefined, judged)).toBe(true)
    expect(binds(copy(), copyGrant(`sha256:${'b'.repeat(64)}`), judged)).toBe(true)
  })

  it('is unjudged while the build embedded no files for it, so no verdict reaches it and its pages are capped at Level 2', () => {
    const [row] = protocolsSource() as [NewBuiltIn]
    const { bundleHash: _none, ...hosted } = row.hosted as NonNullable<NewBuiltIn['hosted']>
    const { sources, handle } = claimed([...seeded({ ...row, hosted })])
    const rowOf = protocolRowsOf(sources, () => undefined)
    const verdict = { integrationFor: async () => ({}) as never, integrationKnown: () => ({ level: 4, by: 'Attila' }) as never, integrationPending: () => false }
    expect(rowOf(handle)?.identity).toBeUndefined()
    expect(createProtocolCap(rowOf, verdict).bindsAt('https://0xa1.web3.orivon')).toBe(true)
  })
})
