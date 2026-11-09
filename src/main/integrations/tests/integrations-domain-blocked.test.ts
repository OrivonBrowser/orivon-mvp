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
import { ARM_MIN_MS } from '../new-list-desk.js'
import type { PageList } from '../page-rows.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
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

  it('gives the page the words a removal was refused with, which say when a row added for this run only goes', async () => {
    const service = startedOver({ 'installed.json': NEWER_ROWS })
    const ask = askOver(service, { remove: async () => ({ ok: false, reason: 'list-unreadable', words: 'It goes when Orivon starts again.' }) })
    expect(await ask({ type: 'remove', id: 'http://127.0.0.1:8080#mine' })).toEqual({ ok: false, reason: 'list-unreadable', detail: 'It goes when Orivon starts again.' })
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

describe('the integrations page and "Start with a new list"', () => {
  const NOW = Date.UTC(2026, 10, 6, 17, 0, 0)

  it('moves nothing for a second press that no first press preceded, and tells the person to press first', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const ask = askOver(service, { now: () => NOW })
    expect(await ask({ type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining('Press "Start with a new list…" first') as string })
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toBe(NEWER_ROWS)
  })

  it('moves the file on the second press, and a cancelled first press does not count', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    let now = NOW
    const ask = askOver(service, { now: () => now })
    expect(await ask({ type: 'armNewList', file: 'installed.json' })).toEqual({ ok: true })
    expect(await ask({ type: 'cancelNewList' })).toEqual({ ok: true })
    now = NOW + ARM_MIN_MS
    expect(await ask({ type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false })
    expect(await ask({ type: 'armNewList', file: 'installed.json' })).toEqual({ ok: true })
    // A person reads what a new list costs first: a second press at the very moment of the first moves nothing.
    expect(await ask({ type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false, reason: 'failed' })
    expect(await ask({ type: 'armNewList', file: 'installed.json' })).toEqual({ ok: true })
    now += ARM_MIN_MS
    expect(await ask({ type: 'startNewList', file: 'installed.json' })).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170001Z' })
  })

  it('arms nothing for a file that is not blocked, or not a file of the registry', async () => {
    const ask = askOver(startedOver({ 'installed.json': NEWER_ROWS }))
    expect(await ask({ type: 'armNewList', file: 'grants.json' })).toMatchObject({ ok: false, reason: 'wrong-state' })
    expect(await ask({ type: 'armNewList', file: '../installed.json' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'startNewList', file: 'nothing.json' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('lists the files set aside, with their copy, once the next start uses a new list, and shows one only by a name the folder holds', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    let now = NOW
    const first = askOver(createIntegrationsService({ userData, privateSession: false, log: () => {} }), { now: () => now })
    await first({ type: 'armNewList', file: 'installed.json' })
    now += ARM_MIN_MS
    await first({ type: 'startNewList', file: 'installed.json' })

    const shown: string[] = []
    const next = askOver(createIntegrationsService({ userData, privateSession: false, log: () => {} }), { showFile: (path) => { shown.push(path) } })
    const listed = await next({ type: 'list' }) as { blocked?: string, setAside?: unknown }
    expect(listed.blocked).toBeUndefined()
    expect(listed.setAside).toEqual([{ file: 'installed.json', name: 'installed.json.set-aside-20261106T170000Z', copy: 'installed.json.corrupt', canShow: true }])
    expect(await next({ type: 'showSetAside', name: 'installed.json.set-aside-20261106T170000Z' })).toEqual({ ok: true })
    expect(shown).toEqual([join(userData, 'integrations', 'installed.json.set-aside-20261106T170000Z')])
    expect(await next({ type: 'showSetAside', name: 'installed.json.corrupt' })).toMatchObject({ ok: false, reason: 'wrong-state' })
    expect(await next({ type: 'showSetAside', name: 5 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(shown).toHaveLength(1)
    const fresh = await askOver(startedOver({}))({ type: 'list' }) as { setAside?: unknown }
    expect(fresh.setAside).toBeUndefined()
  })
})
