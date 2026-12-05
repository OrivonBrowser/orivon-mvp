// The namespaces of the resolvers the build lists are closed to the name router from its first table: before the install subsystem has read a packet or told the list once, a
// name under one is a name the router sends nowhere, and the report says why.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { seeded } from '../../integrations/tests/support.js'
import type { ClaimSource } from '../../verifier/claim-source.js'
import type { NameRouterSource } from '../../verifier/name-router-feed.js'
import { nameRouterSubsystem } from '../../verifier/name-router-subsystem.js'
import { PENDING_RESOLVERS } from '../../verifier/pending-resolvers.js'
import type { ListedSite } from '../listed.js'
import { pendingSeedSubsystem, seedPendingResolvers } from '../pending-seed.js'
import { createPreinstallRecord } from '../record.js'

// The test seam of the name router's subsystem makes requests through Electron's modules, which a unit run has none of.
vi.mock('electron', () => ({ app: {}, net: {}, session: {}, utilityProcess: {} }))

const ORIGIN = 'https://packet.example'
const packet = (namespaces: readonly string[]): ListedSite => ({ site: { address: 'packet.example', folder: 'ens', ids: ['ens'], bundleHash: `sha256:${'a'.repeat(64)}`, publisher: { kind: 'fixed' } }, read: undefined, namespaces })

function registry (entries: readonly IntegrationEntry[], blocked: readonly string[] = []): ClaimSource & NameRouterSource & { readonly blockedFiles: () => readonly string[] } {
  return { entries: () => entries, revocationOf: () => undefined, grants: { stopped: () => new Set(), get: () => undefined, onChange: () => () => {} }, onChange: () => () => {}, blockedFiles: () => blocked }
}

let userData = ''
beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'orivon-pending-seed-')) })
afterEach(() => {
  rmSync(userData, { recursive: true, force: true })
  PENDING_RESOLVERS.set([])
  NAME_ROUTER.setGroups([])
  vi.restoreAllMocks()
})

const ctxOf = (integrations: ReturnType<typeof registry> | undefined, privateSession = false) => ({ app: { getPath: () => userData }, privateSession, integrations }) as never

describe('the resolvers the build lists, before the install subsystem has told the list', () => {
  it('close a name under a listed namespace in the router\'s first table, so it opens nowhere and never reaches DNS', async () => {
    expect(PENDING_RESOLVERS.list(), 'the install subsystem has not set the list').toEqual([])
    const integrations = registry(seeded(engineRowOf('*')))
    await seedPendingResolvers(ctxOf(integrations), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets()).toEqual([{ namespace: '.eth', origin: ORIGIN, state: 'installing', reason: 'it is being added now' }])
    await nameRouterSubsystem.afterReady?.({ integrations } as never)
    expect(NAME_ROUTER.snapshot().table).toBe('fed')
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
    NAME_ROUTER.record('shop.eth', 'address', undefined)
    expect(NAME_ROUTER.answeredBy('shop.eth', undefined), 'no row is asked, the engine row included').toEqual([])
    expect(NAME_ROUTER.pathOf('example.com'), 'every other name keeps its path').toBe('engine')
  })

  it('open as the record says once the packet was added, and stay closed when the registry cannot be used', async () => {
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
    await seedPendingResolvers(ctxOf(registry(seeded(engineRowOf('*')))), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.list(), 'added, and the registry is read').toEqual([])
    await seedPendingResolvers(ctxOf(registry(seeded(engineRowOf('*')), ['installed.json'])), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state]), 'added in the record, installed.json blocked').toEqual([['.eth', 'unreadable']])
    await seedPendingResolvers(ctxOf(undefined), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.list(), 'no registry at all').toEqual(['.eth'])
  })

  it('close every listed namespace in a private window, which adds nothing', async () => {
    await seedPendingResolvers(ctxOf(registry(seeded(engineRowOf('*'))), true), [packet(['.eth', '.og'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'private'], ['.og', 'private']])
  })

  it('go on without a list when this build carries no packet, and say so when the list cannot be made', async () => {
    await pendingSeedSubsystem.afterReady?.(ctxOf(registry(seeded(engineRowOf('*')))))
    expect(PENDING_RESOLVERS.list()).toEqual([])
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await pendingSeedSubsystem.afterReady?.({} as never)
    expect(said).toHaveBeenCalledOnce()
  })
})
