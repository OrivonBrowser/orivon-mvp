// The name router is fed before the route and the other readers of it start, from the registry of integrations, so that no reader finds the table empty (every name
// the engine's); a registry that cannot be read closes the router instead of leaving it empty.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { answeredByVerifierNow, servedByVerifier } from '../../../loader/fetch/verifier-origin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import type { ClaimSource } from '../claim-source.js'
import { nameRouterSubsystem } from '../name-router-subsystem.js'
import type { NameRouterSource } from '../name-router-feed.js'

// The test seam of the subsystem makes requests through Electron's modules, which a unit run has none of.
vi.mock('electron', () => ({ app: {}, net: {}, session: {}, utilityProcess: {} }))

const ENS = builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] })

function registry (entries: readonly IntegrationEntry[]): ClaimSource & NameRouterSource {
  return { entries: () => entries, revocationOf: () => undefined, grants: { stopped: () => new Set(), get: () => undefined, onChange: () => () => {} }, onChange: () => () => {} }
}

afterEach(() => { NAME_ROUTER.setGroups([]); vi.restoreAllMocks() })

describe('the subsystem that feeds the name router', () => {
  it('leaves every name on the engine path until it starts', () => {
    expect(servedByVerifier('https://shop.eth/')).toBe(false)
  })

  it('puts the names of a resolver the registry holds on the integration path as it starts, which the loader reads as the verifier\'s', async () => {
    await nameRouterSubsystem.afterReady?.({ integrations: registry(seeded(ENS)) } as never)
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
    expect(servedByVerifier('https://shop.eth/')).toBe(true)
    expect(NAME_ROUTER.snapshot().table).toBe('fed')
  })

  it('gives the router its first table whatever the registry holds, so the route finds one', async () => {
    NAME_ROUTER.setGroups([])
    await nameRouterSubsystem.afterReady?.({ integrations: registry(seeded()) } as never)
    expect(NAME_ROUTER.hasTable()).toBe(true)
    expect(NAME_ROUTER.pathOf('example.com')).toBe('engine')
  })

  it('closes the router in a run with no registry of integrations, so no name reaches the engine and the report says why', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await nameRouterSubsystem.afterReady?.({} as never)
    expect(NAME_ROUTER.snapshot().table).toBe('closed')
    expect(NAME_ROUTER.pathOf('example.com')).toBe('integration')
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
    expect(answeredByVerifierNow('https://example.com/')).toBe(true)
    expect(said).toHaveBeenCalledOnce()
  })

  it('closes it too when the registry throws as it is read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = { ...registry(seeded(ENS)), entries: () => { throw new Error('the registry file cannot be read') } }
    await nameRouterSubsystem.afterReady?.({ integrations: broken } as never)
    expect(NAME_ROUTER.snapshot().table).toBe('closed')
    expect(NAME_ROUTER.pathOf('example.com')).toBe('integration')
  })

  it('replaces the closed table with the registry\'s when it is fed after', () => {
    NAME_ROUTER.failClosed()
    NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }])
    expect(NAME_ROUTER.snapshot().table).toBe('fed')
    expect(NAME_ROUTER.pathOf('example.com')).toBe('engine')
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
  })
})
