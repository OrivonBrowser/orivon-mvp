import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setState } from '../../../integrations/registry-edit.js'
import { BLOCKED_SUMMARY, blockedWords } from '../blocked-lists.js'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { RegistryStore, RegistryStoreError } from '../registry-store.js'
import { LOOPBACK, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, profile } from './support.js'

const quiet = (): void => {}
const open = (userData: string): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: quiet })
const pathOf = (userData: string, name: string): string => join(userData, 'integrations', name)
const textOf = (userData: string, name: string): string => readFileSync(pathOf(userData, name), 'utf8')
const filesIn = (userData: string): string[] => readdirSync(join(userData, 'integrations')).sort()
const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const monero = cryptoDeclaration('monero')

/** What a newer Orivon wrote: a file of a version this build does not read, holding one entry. */
const NEWER = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })

function with_ (files: Readonly<Record<string, string>>): string {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(pathOf(userData, name), text)
  return userData
}

const noted: NewProblem[] = []
afterEach(() => { setProblemNoter(() => undefined); noted.length = 0 })
function watchNotes (): void {
  setProblemNoter((problem) => { noted.push(problem); return `note${String(noted.length)}` })
}

describe('installed.json that a newer version wrote', () => {
  it('is copied, never written over, and stops an install, a removal and a built-in choice before anything changes', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    expect(service.blockedFiles()).toEqual(['installed.json'])
    expect(readFileSync(`${pathOf(userData, 'installed.json')}.corrupt`, 'utf8')).toBe(NEWER)

    expect(service.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1'))).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.uninstall('https://newer.example#thing')).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.entries().map((entry) => entry.id)).toEqual(['builtin:ipfs-node'])
    expect(service.entries()[0]?.state).toBe('on')

    expect(textOf(userData, 'installed.json')).toBe(NEWER)
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
  })

  it('is still the file of the version that wrote it after a restart, which sets it aside again without a second copy', () => {
    const userData = with_({ 'installed.json': NEWER })
    const first = open(userData)
    expect(first.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(false)
    const second = open(userData)
    expect(second.blockedFiles()).toEqual(['installed.json'])
    expect(second.loadedWholeFor('https://newer.example')).toBe(false)
    expect(textOf(userData, 'installed.json')).toBe(NEWER)
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
  })

  it('is mended by moving it out of the profile folder: the next start has no file and changes are made again', () => {
    const userData = with_({ 'installed.json': NEWER })
    expect(open(userData).blockedFiles()).toEqual(['installed.json'])
    rmSync(pathOf(userData, 'installed.json'))
    const mended = open(userData)
    expect(mended.blockedFiles()).toEqual([])
    expect(mended.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
  })

  it.each([
    ['text that is not JSON', '{ not json'],
    ['a list', '[]'],
    ['no version', '{"entries":[]}'],
    ['no list of rows', '{"version":1}'],
    ['nothing', '']
  ])('is blocked the same way for %s', (_why, text) => {
    const userData = with_({ 'installed.json': text })
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['installed.json'])
    expect(service.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1'))).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(textOf(userData, 'installed.json')).toBe(text)
  })

  it('is not blocked for a file that is absent or holds a list', () => {
    expect(open(profile()).blockedFiles()).toEqual([])
    expect(open(with_({ 'installed.json': '{"version":1,"entries":[]}' })).blockedFiles()).toEqual([])
  })

  it('is no reason to refuse in a private window, which holds its own copies and writes nothing', () => {
    const userData = with_({ 'installed.json': NEWER })
    const session = createIntegrationsService({ userData, privateSession: true, log: quiet })
    expect(session.blockedFiles()).toEqual([])
  })

  it('reaches a report as a note of fixed words that name no path, each time a change is refused', () => {
    watchNotes()
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    expect(noted).toEqual([{ area: 'integration', summary: BLOCKED_SUMMARY, code: 'list-unreadable', detail: 'installed.json cannot be used and is not written over' }])
    expect(BLOCKED_SUMMARY).not.toMatch(/json|\/|\\/)
    service.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1'))
    expect(noted).toHaveLength(2)
    expect(service.noteBlocked()).toBe('note3')
  })

  it('notes nothing for a profile whose files can be used', () => {
    watchNotes()
    const service = open(profile())
    service.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1'))
    expect(noted).toEqual([])
    expect(service.noteBlocked()).toBeUndefined()
  })
})

describe('the store of installed.json and builtins.json', () => {
  it('throws before it writes either file while one cannot be used', () => {
    const userData = with_({ 'builtins.json': '{ not json' })
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    store.load()
    expect(store.blockedFiles).toEqual(['builtins.json'])
    expect(() => { store.save([], []) }).toThrow(RegistryStoreError)
    expect(textOf(userData, 'builtins.json')).toBe('{ not json')
    expect(existsSync(pathOf(userData, 'installed.json'))).toBe(false)
  })
})

describe('grants.json that cannot be used', () => {
  it('is copied and read as empty, and a record of a kept address is refused with the file unchanged', () => {
    const userData = with_({ 'grants.json': 'not json at all' })
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.list()).toEqual([])
    expect(store.blocked).toBe(true)
    expect(() => { store.put(grantFor(monero)) }).toThrow(GrantStoreError)
    expect(() => { store.putAll([grantFor(monero)]) }).toThrow(GrantStoreError)
    expect(store.list()).toEqual([])
    expect(textOf(userData, 'grants.json')).toBe('not json at all')
    expect(readFileSync(`${pathOf(userData, 'grants.json')}.corrupt`, 'utf8')).toBe('not json at all')
  })

  it('holds a record of an address that is not kept for this run, and leaves the file as it is', () => {
    const userData = with_({ 'grants.json': NEWER_GRANTS })
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const local = grantFor(monero, LOOPBACK)
    store.put(local)
    expect(store.get(local.principal)).toEqual(local)
    expect(textOf(userData, 'grants.json')).toBe(NEWER_GRANTS)
  })

  it('does not block a file that is absent or holds a list', () => {
    expect(new GrantStore(profile(), { writable: true, log: quiet }).blocked).toBe(false)
    expect(new GrantStore(with_({ 'grants.json': '{"version":1,"grants":[]}' }), { writable: true, log: quiet }).blocked).toBe(false)
  })

  it('stops a removal before it takes the rows, and an install of a kept site, through the service', () => {
    const userData = profile()
    const first = open(userData)
    expect(first.install(installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
    first.grants.put(grantFor(nodeDeclaration('mynode', ['IPFS_0_1'])))
    const before = textOf(userData, 'installed.json')
    writeFileSync(pathOf(userData, 'grants.json'), NEWER_GRANTS)
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['grants.json'])
    expect(service.uninstall('https://site.example#mynode')).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.entries().map((entry) => entry.id)).toEqual(['https://site.example#mynode'])
    expect(textOf(userData, 'installed.json')).toBe(before)
    expect(textOf(userData, 'grants.json')).toBe(NEWER_GRANTS)
  })

  it('reaches a report, with its words naming the file and the way out', () => {
    watchNotes()
    const userData = with_({ 'grants.json': NEWER_GRANTS })
    open(userData)
    expect(noted.map((each) => each.code)).toEqual(['list-unreadable'])
    const words = blockedWords(['grants.json'])
    expect(words).toContain('integrations/grants.json')
    expect(words).toContain('move integrations/grants.json out of the profile folder')
    expect(words).toContain('open the version of Orivon that wrote it')
    expect(words).not.toContain('Try again')
  })
})

describe('the words of a blocked file', () => {
  it('say what is kept, what stops, and the two ways out, for one file and for several', () => {
    expect(blockedWords(['installed.json'])).toBe('Orivon cannot use the list of integrations you installed (integrations/installed.json): another version of Orivon wrote it, or it cannot be read. Orivon leaves it as it is and writes nothing over it, so no integration is added, changed or removed until then. To go on, open the version of Orivon that wrote it, or quit Orivon, move integrations/installed.json out of the profile folder to start with a new one, and start Orivon again.')
    const both = blockedWords(['installed.json', 'grants.json'])
    expect(both).toContain('the list of integrations you installed and the record of what you allowed each of them (integrations/installed.json and integrations/grants.json): another version of Orivon wrote them, or they cannot be read')
    expect(both).toContain('move integrations/installed.json and integrations/grants.json out of the profile folder to start with new ones')
  })
})
