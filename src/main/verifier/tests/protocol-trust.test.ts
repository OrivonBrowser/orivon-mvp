import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { builtIn, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { createProtocolCap, protocolRowsOf } from '../protocol-trust.js'
import { claimSchemesFrom } from '../scheme-claims.js'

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

  it('is the id of the shipped row for a built-in row, and the bundle its install pinned for an installed one', () => {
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

  it('binds when no scores are up, as for an unjudged integration', () => {
    const { sources } = claimed(INSTALLED)
    expect(createProtocolCap(protocolRowsOf(sources, grantOf), undefined).bindsAt(ORIGIN)).toBe(true)
  })
})
