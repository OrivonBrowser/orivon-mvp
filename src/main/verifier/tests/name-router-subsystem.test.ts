// The name router is fed before the route and the other readers of it start, from the registry of integrations, so that no reader finds the table empty (every name
// the engine's); a registry that cannot be read closes the router instead of leaving it empty.

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { answeredByVerifierNow, servedByVerifier } from '../../../loader/fetch/verifier-origin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import type { ClaimSource } from '../claim-source.js'
import { foundDomains, foundDomainsSubsystem, isFoundHost } from '../../route/tunnel-domains-subsystem.js'
import { isNameOutsideDns } from '../../route/outside-dns.js'
import { nameRouterSubsystem } from '../name-router-subsystem.js'
import type { NameRouterSource } from '../name-router-feed.js'

// The test seam of the subsystem makes requests through Electron's modules, which a unit run has none of.
vi.mock('electron', () => ({ app: {}, net: {}, session: {}, utilityProcess: {} }))

const ENS = builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] })

function registry (entries: readonly IntegrationEntry[]): ClaimSource & NameRouterSource {
  return { entries: () => entries, revocationOf: () => undefined, grants: { stopped: () => new Set(), get: () => undefined, onChange: () => () => {} }, onChange: () => () => {} }
}

afterEach(async () => { NAME_ROUTER.setGroups([]); vi.restoreAllMocks(); await foundDomainsSubsystem.beforeQuit?.() })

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

describe('the name router and the domains found for a proxy', () => {
  const record = { domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' }

  async function start (found: readonly unknown[], privateSession = false): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), 'found-subsystem-'))
    writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found }))
    const ctx = { app: { getPath: () => dir }, privateSession, integrations: { ...registry(seeded(ENS)), blockedFiles: () => [], holdsUnreadable: () => false } } as never
    await foundDomainsSubsystem.afterReady?.(ctx)
    await nameRouterSubsystem.afterReady?.(ctx)
  }

  it('gives the router a group for each domain the profile found for a proxy, on the engine path', async () => {
    await start([record])
    expect(NAME_ROUTER.engineDomains()).toEqual(['tunnelled'])
    expect(NAME_ROUTER.pathOf('shop.tunnelled')).toBe('engine')
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
  })

  it('feeds it again when the record changes, and a switched-off domain opens nowhere', async () => {
    await start([record])
    foundDomains()?.setState('.tunnelled', 'off')
    expect(NAME_ROUTER.pathOf('shop.tunnelled')).toBe('integration')
    foundDomains()?.forget('.tunnelled')
    expect(NAME_ROUTER.integrationDomains()).toEqual(['eth', 'orivon'])
  })

  it('tells the address bar, the https upgrade and a report which hosts are under a found domain, switched on or off, and none before the record opens or after it goes', async () => {
    expect(isFoundHost('shop.tunnelled')).toBe(false)
    await start([record])
    for (const host of ['shop.tunnelled', 'SHOP.Tunnelled.', 'a.b.tunnelled']) expect(isFoundHost(host), host).toBe(true)
    for (const host of ['tunnelled', 'shop.example.com', '127.0.0.1', '[::1]', 'tunnelled.example.com']) expect(isFoundHost(host), host).toBe(false)
    foundDomains()?.setState('.tunnelled', 'off')
    expect(isFoundHost('shop.tunnelled')).toBe(true)
    foundDomains()?.forget('.tunnelled')
    expect(isFoundHost('shop.tunnelled')).toBe(false)
  })

  it('tells the address bar which typed names no public DNS serves and no integration answers: found or not yet, but never one the verifier serves or the root zone holds', async () => {
    await start([])
    for (const host of ['shop.tunnelled', 'other.unfound']) expect(isNameOutsideDns(host), host).toBe(true)
    for (const host of ['vitalik.eth', 'shop.orivon', 'example.com', 'localhost', '127.0.0.1']) expect(isNameOutsideDns(host), host).toBe(false)
    await start([record])
    expect(isNameOutsideDns('shop.tunnelled')).toBe(true)
    foundDomains()?.setState('.tunnelled', 'off')
    expect(isNameOutsideDns('shop.tunnelled'), 'a name found and switched off is still one the bar opens over http').toBe(true)
  })

  it('keeps no record on disk in a private session, whatever the profile holds', async () => {
    await start([record], true)
    expect(foundDomains()?.list()).toEqual([])
    expect(NAME_ROUTER.engineDomains()).toEqual([])
  })

  it('is not open once the browser quits', async () => {
    await start([record])
    expect(foundDomains()).toBeDefined()
    await foundDomainsSubsystem.beforeQuit?.()
    expect(foundDomains()).toBeUndefined()
  })
})
