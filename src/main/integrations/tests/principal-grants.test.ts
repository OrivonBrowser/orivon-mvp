// What an install and an update write into the broker's ledger for a principal, and the registration of the installed principals at a start:
// every principal is registered from its installed declaration and no other, and a kind is granted only as accepted.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, memoryLedgerStorage } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { acceptedKinds, clearHeldKinds, grantAtInstall, moveAtUpdate } from '../principal-grants.js'
import { capabilityGrantId } from '../planned-grants.js'
import { principalManifest, registerInstalledPrincipals } from '../principal-manifest.js'

const ORIGIN = 'https://site.example'
const principal = integrationPrincipal(ORIGIN, 'sol') ?? ''
const declare = (capabilities: Record<string, unknown> | undefined): Integration => ({ type: 'search', id: 'sol', name: 'Sol', url: 'https://search.example/?q=%s', ...(capabilities === undefined ? {} : { capabilities }) }) as Integration
const tcp = (...hosts: string[]) => ({ net: { tcp: { connect: hosts } } })
const held = async (broker: ReturnType<typeof createBroker>): Promise<Record<string, readonly string[]>> => Object.fromEntries((await broker.app.grants(principal)).map((grant) => [grant.capability, grant.patterns]))

describe('what an install grants a principal', () => {
  it('grants an accepted kind over the declared patterns only, and a kind nobody accepted not at all', async () => {
    const broker = createBroker(baseDeps())
    const declaration = declare({ ...tcp('a.example:443'), secrets: {} })
    await grantAtInstall(broker, principal, declaration, '1.0.0', acceptedKinds(declaration, [{ id: capabilityGrantId('tcp.connect'), risk: 3, optional: false, on: true }]))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443'] })
  })

  it('starts from nothing: what a principal of the same name held before is not held again', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(principal, principalManifest(declare(tcp('old.example:443')), '1.0.0'))
    await broker.grant(principal, 'tcp.connect', ['old.example:443'])
    await grantAtInstall(broker, principal, declare(tcp('a.example:443')), '1.0.0', ['tcp.connect'])
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443'] })
  })
})

describe('what an install clears first', () => {
  const leftover = { 'tcp.connect': { patterns: ['a.example:443'], grantedAt: 1 } }
  afterEach(() => { vi.restoreAllMocks() })

  it('forgets the kinds a take-back left under the principal, so a registration after it reads none back', async () => {
    const storage = memoryLedgerStorage()
    storage.grants.set(principal, leftover)
    const broker = createBroker(baseDeps({ ledgerStorage: storage }))
    await clearHeldKinds(broker, principal)
    expect(await broker.integrationPrincipalsWithKinds()).not.toContain(principal)
    await broker.registerApp(principal, principalManifest(declare(tcp('a.example:443')), '1.0.0'))
    expect(await held(broker)).toEqual({})
  })

  it('asks the ledger and forgets nothing when it holds no kind for the principal, nor for another one', async () => {
    const forgetOrigin = vi.fn(async () => {})
    await clearHeldKinds({ forgetOrigin, integrationPrincipalsWithKinds: async () => [integrationPrincipal(ORIGIN, 'other') ?? ''] }, principal)
    expect(forgetOrigin).not.toHaveBeenCalled()
  })

  it('throws when the disk would not delete the file and the ledger names the principal still, which a registration would read back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const storage = memoryLedgerStorage()
    storage.grants.set(principal, leftover)
    const broker = createBroker(baseDeps({ ledgerStorage: { ...storage, deleteGrants: () => { throw new Error('the file is locked') } } }))
    await expect(clearHeldKinds(broker, principal)).rejects.toThrow('could not be deleted')
    expect(await broker.integrationPrincipalsWithKinds()).toContain(principal)
  })
})

describe('what an update grants a principal', () => {
  const update = (installed: Integration, next: Integration, over: Partial<Parameters<typeof moveAtUpdate>[1]> = {}): Parameters<typeof moveAtUpdate>[1] =>
    ({ principal, installed, installedVersion: '1.0.0', next, version: '1.0.1', typeChanged: false, asked: [], accepted: [], ...over })

  it('grants a widened kind only as accepted, re-bounds a narrower one, and revokes a kind that is no longer declared', async () => {
    const broker = createBroker(baseDeps())
    const installed = declare({ ...tcp('a.example:443', 'b.example:443'), secrets: {} })
    await grantAtInstall(broker, principal, installed, '1.0.0', ['tcp.connect', 'secrets'])
    await moveAtUpdate(broker, update(installed, declare(tcp('a.example:443'))))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443'] })
    const wider = declare(tcp('a.example:443', 'c.example:443'))
    await moveAtUpdate(broker, update(declare(tcp('a.example:443')), wider, { asked: ['tcp.connect'], accepted: [] }))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443'] })
    await moveAtUpdate(broker, update(declare(tcp('a.example:443')), wider, { asked: ['tcp.connect'], accepted: ['tcp.connect'] }))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443', 'c.example:443'] })
  })

  it('forgets the old kinds on a change of type and grants only what the answer accepted', async () => {
    const broker = createBroker(baseDeps())
    const installed = declare({ ...tcp('a.example:443'), secrets: {} })
    await grantAtInstall(broker, principal, installed, '1.0.0', ['tcp.connect', 'secrets'])
    await moveAtUpdate(broker, update(installed, declare({ ...tcp('b.example:443'), secrets: {} }), { typeChanged: true, accepted: ['tcp.connect'] }))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['b.example:443'] })
  })

  it('puts the entry back to how it was when asked to, after the move', async () => {
    const broker = createBroker(baseDeps())
    const installed = declare({ ...tcp('a.example:443'), secrets: {} })
    await grantAtInstall(broker, principal, installed, '1.0.0', ['tcp.connect', 'secrets'])
    const restore = await moveAtUpdate(broker, update(installed, declare(tcp('b.example:443')), { asked: ['tcp.connect'], accepted: ['tcp.connect'] }))
    expect(await held(broker)).toEqual({ 'tcp.connect': ['b.example:443'] })
    await restore()
    expect(await held(broker)).toEqual({ 'tcp.connect': ['a.example:443'], secrets: [] })
  })
})

describe('the registration of the installed principals at a start', () => {
  const row = (declaration: Integration, over: Partial<IntegrationEntry> = {}): IntegrationEntry => ({ id: `${ORIGIN}#${declaration.id}`, principal: integrationPrincipal(ORIGIN, declaration.id) ?? undefined, origin: ORIGIN, builtIn: false, declaration, ...over }) as unknown as IntegrationEntry

  it('registers each installed principal that declares capabilities from the declaration its row holds and the version its record holds', async () => {
    const registerApp = vi.fn(async () => {})
    const installed = declare(tcp('a.example:443'))
    const integrations = { entries: () => [row(installed), row(installed), row(declare(undefined), { id: `${ORIGIN}#plain`, principal: integrationPrincipal(ORIGIN, 'plain') ?? '' }), row(installed, { id: 'builtin:x', builtIn: true })], grants: { get: () => ({ version: '1.2.3' }) } }
    await registerInstalledPrincipals({ integrations: integrations as never, broker: { registerApp } })
    expect(registerApp.mock.calls).toEqual([[principal, principalManifest(installed, '1.2.3')]])
  })

  it('registers nothing for a row with no record, and one that fails does not stop the rest', async () => {
    const registerApp = vi.fn(async () => { throw new Error('floor not saved') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const integrations = { entries: () => [row(declare(tcp('a.example:443')))], grants: { get: () => undefined } }
    await registerInstalledPrincipals({ integrations: integrations as never, broker: { registerApp } })
    expect(registerApp).not.toHaveBeenCalled()
    await registerInstalledPrincipals({ integrations: { ...integrations, grants: { get: () => ({ version: '1.0.0' }) } } as never, broker: { registerApp } })
    expect(registerApp).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
