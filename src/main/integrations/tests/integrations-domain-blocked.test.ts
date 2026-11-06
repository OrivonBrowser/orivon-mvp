import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { blockedWords } from '../blocked-lists.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'integrations' as const, contents: {} as WebContents }
const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const NEWER_ROWS = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })

afterEach(() => { setProblemNoter(() => undefined) })

function profileWith (files: Readonly<Record<string, string>>): string {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(userData, 'integrations', name), text)
  return userData
}

function askOver (service: IntegrationsService, extra: Partial<IntegrationsDomainDeps> = {}): (command: unknown) => Promise<unknown> {
  const domain = integrationsDomain({ service, modules: [], ...extra })
  return async (command) => await domain.handle(command, caller)
}

function startedOver (files: Readonly<Record<string, string>>): IntegrationsService {
  const service = createIntegrationsService({ userData: profileWith(files), privateSession: false, log: () => {} })
  service.seedBuiltIns([IPFS])
  return service
}

describe('the integrations page while a file of the registry cannot be used', () => {
  it('lists the words that say which file and the way out, and no words while every file can be used', async () => {
    const blocked = askOver(startedOver({ 'installed.json': NEWER_ROWS }))
    expect(await blocked({ type: 'list' })).toMatchObject({ blocked: blockedWords(['installed.json']) })
    const fine = (await askOver(startedOver({}))({ type: 'list' })) as PageList & { blocked?: string }
    expect(fine.blocked).toBeUndefined()
  })

  it('answers a change with the reason and the same words, and changes nothing', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    service.seedBuiltIns([IPFS, builtIn('second-node', 'network-node', 'IPFS_0_1')])
    const ask = askOver(service)
    const refused = { ok: false, reason: 'list-unreadable', detail: blockedWords(['installed.json']) }
    const order = (): string[] => service.entries().map((row) => row.id)
    const before = order()
    expect(await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'off' })).toEqual(refused)
    expect(await ask({ type: 'move', id: 'builtin:second-node', key: 'IPFS_0_1', toIndex: 0 })).toEqual(refused)
    expect(await ask({ type: 'setPrivateWindows', id: 'builtin:ipfs-node', allowed: true })).toEqual(refused)
    expect(service.entries().map((row) => row.state)).toEqual(['on', 'on'])
    expect(order()).toEqual(before)
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toBe(NEWER_ROWS)
  })

  it('answers a removal and a switch of what was accepted the same way when it is grants.json that cannot be used', async () => {
    const userData = profile()
    const first = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    expect(first.install(installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), NEWER_GRANTS)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const ask = askOver(service, { remove: async (id) => { const gone = service.uninstall(id); return gone.ok ? { ok: true, bundleReleased: false } : { ok: false, reason: 'list-unreadable' } } })
    const refused = { ok: false, reason: 'list-unreadable', detail: blockedWords(['grants.json']) }
    expect(await ask({ type: 'remove', id: 'https://site.example#mine' })).toEqual(refused)
    expect(await ask({ type: 'setGrant', id: 'https://site.example#mine', grant: 'network-node', on: false })).toEqual(refused)
    expect(await ask({ type: 'override', id: 'https://site.example#mine', code: 'IPFS_0_1', chosen: null })).toEqual(refused)
    expect(service.entries().map((row) => row.id)).toEqual(['https://site.example#mine'])
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toBe(NEWER_GRANTS)
  })

  it('opens a report about the note main made, and about nothing when no file is blocked', async () => {
    setProblemNoter(() => 'abc123')
    const opened: string[] = []
    const deps = { openReport: (path: string) => { opened.push(path) } }
    expect(await askOver(startedOver({ 'installed.json': NEWER_ROWS }), deps)({ type: 'reportBlocked' })).toEqual({ ok: true })
    expect(opened).toEqual(['/problem/abc123'])
    expect(await askOver(startedOver({}), deps)({ type: 'reportBlocked' })).toEqual({ ok: false, reason: 'wrong-state', detail: undefined })
    expect(opened).toEqual(['/problem/abc123'])
  })
})
