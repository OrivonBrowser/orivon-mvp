// The namespaces of the resolvers the build lists are closed to the name router from its first table: before the install subsystem has read a packet or told the list once, a
// name under one is a name the router sends nowhere, and the report says why.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { MAX_ROWS } from '../../integrations/entry-codec.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { RegistryStore } from '../../integrations/registry-store.js'
import { setAsideList } from '../../integrations/set-aside-list.js'
import { setPrivateWindows } from '../../../integrations/registry-edit.js'
import { installed, resolverDeclaration, seeded, widgetRows } from '../../integrations/tests/support.js'
import type { ClaimSource } from '../../verifier/claim-source.js'
import { nameGroupsOf } from '../../verifier/name-router-feed.js'
import type { NameRouterSource } from '../../verifier/name-router-feed.js'
import { nameRouterSubsystem } from '../../verifier/name-router-subsystem.js'
import { PENDING_RESOLVERS, createPendingResolvers } from '../../verifier/pending-resolvers.js'
import type { PendingPacket } from '../../verifier/pending-resolvers.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { ListedSite } from '../listed.js'
import { pendingNow, pendingOrKept, pendingSeedSubsystem, seedPendingResolvers } from '../pending-seed.js'
import { createPreinstallRecord } from '../record.js'

// The test seam of the name router's subsystem makes requests through Electron's modules, which a unit run has none of.
vi.mock('electron', () => ({ app: {}, net: {}, session: {}, utilityProcess: {} }))

const ORIGIN = 'https://packet.example'
const packet = (namespaces: readonly string[]): ListedSite => ({ site: { address: 'packet.example', folder: 'ens', ids: ['ens'], bundleHash: `sha256:${'a'.repeat(64)}`, publisher: { kind: 'fixed' } }, read: undefined, namespaces })

function registry (entries: readonly IntegrationEntry[], blocked: readonly string[] = []): ClaimSource & NameRouterSource & { readonly blockedFiles: () => readonly string[], readonly unusableFiles: () => readonly string[], readonly holdsUnreadable: (origin: string) => boolean } {
  return { entries: () => entries, revocationOf: () => undefined, grants: { stopped: () => new Set(), get: () => undefined, onChange: () => () => {} }, onChange: () => () => {}, blockedFiles: () => blocked, unusableFiles: () => blocked, holdsUnreadable: () => false }
}

let userData = ''
beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'orivon-pending-seed-')) })
afterEach(() => {
  rmSync(userData, { recursive: true, force: true })
  PENDING_RESOLVERS.set([])
  NAME_ROUTER.setGroups([])
  vi.restoreAllMocks()
})

const ctxOf = (integrations: unknown, privateSession = false) => ({ app: { getPath: () => userData }, privateSession, integrations }) as never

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

describe('a packet the record says was added, while the registry cannot show its row', () => {
  const added = (): void => {
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
  }
  const serviceOver = (rows: string | readonly ReturnType<typeof seeded>[number][]) => {
    if (typeof rows === 'string') {
      mkdirSync(join(userData, 'integrations'), { recursive: true })
      writeFileSync(join(userData, 'integrations', 'installed.json'), rows)
    } else {
      new RegistryStore(userData, { writable: true, log: () => {} }).save([], rows)
    }
    return createIntegrationsService({ userData, privateSession: false, log: () => {} })
  }
  const names = installed(resolverDeclaration('names', ['.eth']), '.eth', ORIGIN)

  it('opens the namespace when the row is read', async () => {
    added()
    await seedPendingResolvers(ctxOf(serviceOver(seeded(names))), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.list()).toEqual([])
  })

  it('keeps the namespace closed while the row is one this build cannot read', async () => {
    added()
    const unread = `{"version":1,"entries":[{"id":"${ORIGIN}#names","origin":"${ORIGIN}","type":"teleport"}]}`
    await seedPendingResolvers(ctxOf(serviceOver(unread)), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'unreadable']])
  })

  it('keeps the namespace closed while the row is past the rows this build reads', async () => {
    added()
    await seedPendingResolvers(ctxOf(serviceOver([...seeded(names), ...widgetRows(MAX_ROWS)])), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'unreadable']])
  })

  it('keeps the namespace closed after a new list and a restart, until the packet is added again', async () => {
    added()
    // A list another version wrote cannot be used; the person starts a new one, and the next start finds an empty registry that can be read.
    const folder = join(userData, 'integrations')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'installed.json'), '{"version":2,"entries":[]}')
    expect(createIntegrationsService({ userData, privateSession: false, log: () => {} }).blockedFiles()).toEqual(['installed.json'])
    expect(setAsideList(userData, 'installed.json', Date.UTC(2026, 11, 5, 8, 0, 0))).toMatchObject({ ok: true })
    const restarted = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    expect(restarted.blockedFiles(), 'the new list can be read').toEqual([])
    await seedPendingResolvers(ctxOf(restarted), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'installing']])
    added()
    await seedPendingResolvers(ctxOf(restarted), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.list(), 'added again').toEqual([])
  })
})

describe('a private window, which reads no record', () => {
  const names = installed(resolverDeclaration('names', ['.eth']), '.eth', ORIGIN)
  /** The registry a private session runs when the profile holds the row of `.eth` and `allowed` says whether the person let it into private windows. */
  const privateOver = (allowed: boolean) => {
    const rows = seeded(engineRowOf('*'), engineRowOf('.eth'), names)
    const edit = setPrivateWindows(rows, `${ORIGIN}#names`, allowed)
    if (!edit.ok) throw new Error(edit.reason)
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], edit.entries)
    return createIntegrationsService({ userData, privateSession: true, log: () => {} })
  }

  it('leaves the namespace to the profile\'s own row when the registry it runs holds the packet\'s row, and no row says "Not added" beside it', async () => {
    const service = privateOver(true)
    expect(service.entries().some((entry) => entry.id === `${ORIGIN}#names`), 'the row is in the private registry').toBe(true)
    await seedPendingResolvers(ctxOf(service, true), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets()).toEqual([])
    // The router's table over that registry with its engine rows, which the file does not hold: the engine row of `.eth` is as the registry has it.
    const groups = nameGroupsOf(registry(seeded(engineRowOf('*'), engineRowOf('.eth'), names)), new Set(), () => {}, [], PENDING_RESOLVERS.packets())
    const eth = groups.find((group) => group.key === '.eth')
    expect(eth?.rows.map((row) => row.kind).sort(), 'the person\'s group').toEqual(['engine', 'integration'])
    expect(eth?.rows.some((row) => 'closed' in row), 'the engine row is not forced off').toBe(false)
  })

  it('keeps a namespace closed when the registry holds no row of the packet: one the profile never added, or one not allowed in private windows', async () => {
    await seedPendingResolvers(ctxOf(privateOver(true), true), [packet(['.eth', '.og'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state]), 'the profile never added `.og`').toEqual([['.og', 'private']])
    await seedPendingResolvers(ctxOf(privateOver(false), true), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state]), 'the row is kept out of private windows').toEqual([['.eth', 'private']])
  })

  it('keeps it closed while builtins.json cannot be used, which the profile reads as the person\'s switches lost: this run sees the file as the profile does', async () => {
    privateOver(true)
    writeFileSync(join(userData, 'integrations', 'builtins.json'), '{"version":2,"entries":[]}')
    const service = createIntegrationsService({ userData, privateSession: true, log: () => {} })
    expect(service.blockedFiles(), 'a private run changes nothing, so it lists none as blocked').toEqual([])
    expect(service.unusableFiles()).toEqual(['builtins.json'])
    await seedPendingResolvers(ctxOf(service, true), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'private']])
  })

  it('keeps it closed while a row this build keeps unread may be the packet\'s', async () => {
    const service = privateOver(true)
    const withUnread = { ...service, holdsUnreadable: () => true }
    await seedPendingResolvers(ctxOf(withUnread, true), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'private']])
  })
})

describe('a list of the resolvers not added that cannot be made', () => {
  const unreadable = { ...registry(seeded(engineRowOf('*'))), unusableFiles: () => { throw new Error('the registry threw') } }
  const noted: NewProblem[] = []
  // The record says the packet was added, so the list asks the registry, which throws.
  beforeEach(() => {
    noted.length = 0
    setProblemNoter((problem) => { noted.push(problem); return 'id' })
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
  })
  afterEach(() => { setProblemNoter(() => undefined) })

  it('closes every namespace the build embedded at the seed, never opens one, and says so in the log and the report', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await seedPendingResolvers(ctxOf(unreadable), [packet(['*', '.eth', '.og'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, origin, state }) => [namespace, origin, state])).toEqual([['.eth', ORIGIN, 'installing'], ['.og', ORIGIN, 'installing']])
    expect(PENDING_RESOLVERS.packets()[0]?.reason).toBe('the browser could not tell whether it was added')
    expect(said).toHaveBeenCalledOnce()
    expect(noted.map(({ code, area }) => [area, code])).toEqual([['integration', 'preinstall-pending-unread']])
    expect(noted[0]?.detail).toContain('the registry threw')
    await nameRouterSubsystem.afterReady?.({ integrations: registry(seeded(engineRowOf('*'))) } as never)
    expect(NAME_ROUTER.pathOf('shop.eth'), 'a name under a listed namespace opens nowhere').toBe('integration')
    NAME_ROUTER.record('shop.eth', 'address', undefined)
    expect(NAME_ROUTER.answeredBy('shop.eth', undefined)).toEqual([])
  })

  it('closes them as private ones in a private window', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await seedPendingResolvers(ctxOf(unreadable, true), [packet(['.eth'])])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'private']])
  })

  it('keeps the list in force when one is, whatever it holds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = async (): Promise<readonly PendingPacket[]> => { throw new Error('no list') }
    const last: readonly PendingPacket[] = [{ namespace: '.og', origin: ORIGIN, state: 'refused', reason: 'it could not be installed' }]
    expect(await pendingOrKept(failing, [packet(['.eth'])], false, last)).toBe(last)
    expect(await pendingOrKept(failing, [packet(['.eth'])], false, [])).toEqual([])
    expect(noted.map(({ summary }) => summary)).toEqual(Array(2).fill('The name resolvers this browser carries that are not added could not be listed again, so the last list stands.'))
    expect((await pendingOrKept(failing, [packet(['.eth'])], false, undefined)).map(({ namespace }) => namespace), 'no list in force').toEqual(['.eth'])
  })

  it('says nothing and takes the list as made when it can be made', async () => {
    const made: readonly PendingPacket[] = [{ namespace: '.eth', origin: ORIGIN, state: 'refused', reason: 'it could not be installed' }]
    expect(await pendingOrKept(async () => made, [packet(['.eth', '.og'])], false, undefined)).toBe(made)
    expect(noted).toEqual([])
  })
})

describe('the list of the resolvers not added, before any list was told', () => {
  const failing = async (): Promise<readonly PendingPacket[]> => { throw new Error('no list') }

  it('closes every embedded namespace when it cannot be made at the first start, where the list in force is empty only because nothing was said', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const resolvers = createPendingResolvers()
    expect(resolvers.listed()).toBe(false)
    expect((await pendingNow(resolvers, failing, [packet(['*', '.eth'])], false)).map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'installing']])
    resolvers.set([])
    expect(resolvers.listed()).toBe(true)
    expect(await pendingNow(resolvers, failing, [packet(['.eth'])], false), 'once a list was told, it stands').toEqual([])
  })
})
