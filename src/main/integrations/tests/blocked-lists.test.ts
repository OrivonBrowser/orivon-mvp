import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setState } from '../../../integrations/registry-edit.js'
import { BLOCKED_SUMMARY, blockedItem, blockedWords } from '../blocked-lists.js'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { RegistryStore, RegistryStoreError } from '../registry-store.js'
import { LOOPBACK, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, profile, seeded } from './support.js'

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
  const choice = { id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'off' as const, order: 0 }

  it('throws before it writes either file while one cannot be used', () => {
    const userData = with_({ 'builtins.json': '{ not json' })
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    store.load()
    expect(store.blockedFiles).toEqual(['builtins.json'])
    expect(() => { store.save([], []) }).toThrow(RegistryStoreError)
    expect(() => { store.save([choice], []) }).toThrow(RegistryStoreError)
    expect(textOf(userData, 'builtins.json')).toBe('{ not json')
    expect(existsSync(pathOf(userData, 'installed.json'))).toBe(false)
  })

  it('tells a change that records something from one that records nothing', () => {
    const store = new RegistryStore(with_({ 'builtins.json': '{ not json' }), { writable: true, log: quiet })
    store.load()
    const local = installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1', LOOPBACK)
    const kept = installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1')
    const rowsOf = (...inputs: Parameters<typeof seeded>) => seeded(...inputs)
    expect(store.records({ choices: [], installed: [] }, { choices: [], installed: rowsOf(local) })).toBe(false)
    expect(store.records({ choices: [], installed: [] }, { choices: [], installed: rowsOf(kept) })).toBe(true)
    expect(store.records({ choices: [], installed: [] }, { choices: [choice], installed: [] })).toBe(true)
  })

  it('holds every site and every principal unread while installed.json cannot be used, and none while it can', () => {
    const blocked = new RegistryStore(with_({ 'installed.json': NEWER }), { writable: true, log: quiet })
    blocked.load()
    expect(blocked.holdsUnreadable('https://anywhere.example')).toBe(true)
    expect(blocked.unreadPrincipalsOf('https://anywhere.example')).toEqual({ principals: [], unnamed: true })
    const fine = new RegistryStore(with_({ 'builtins.json': '{ not json' }), { writable: true, log: quiet })
    fine.load()
    expect(fine.holdsUnreadable('https://anywhere.example')).toBe(false)
    expect(fine.unreadPrincipalsOf('https://anywhere.example')).toEqual({ principals: [], unnamed: false })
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

  it('refuses a record of a kept address though a copy of the file was made, and the file a newer version wrote is left as it is', () => {
    const userData = with_({ 'grants.json': NEWER_GRANTS })
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(() => { store.put(grantFor(monero)) }).toThrow(GrantStoreError)
    expect(store.get(grantFor(monero).principal)).toBeUndefined()
    expect(textOf(userData, 'grants.json')).toBe(NEWER_GRANTS)
    expect(readFileSync(`${pathOf(userData, 'grants.json')}.corrupt`, 'utf8')).toBe(NEWER_GRANTS)
  })

  it('holds a record of an address that is not kept for this run, which is a control: it records nothing either way', () => {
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
    expect(words).toContain('Integrations, Health says how')
    expect(words).toContain('open the version of Orivon that can read it')
    expect(words).not.toContain('Try again')
  })
})

describe('the card of a blocked file that Orivon has no copy of', () => {
  it.each([
    ['too-large', 'the file is larger than 8 MB.'],
    ['unreadable', 'it is not a file Orivon can read.'],
    ['copies-used-up', 'the copies of damaged files beside it are used up.'],
    ['not-written', 'a copy could not be written beside it.']
  ] as const)('offers no new list when the cause is %s, and says to quit Orivon and move the file by hand', (cause, why) => {
    for (const file of ['installed.json', 'grants.json', 'builtins.json'] as const) {
      const item = blockedItem(file, undefined, cause)
      expect(item.confirm).toBeUndefined()
      expect(item.byHand).toContain(`Orivon cannot copy integrations/${file}: ${why}`)
      expect(item.byHand).toContain('quit Orivon, move the file out of its folder by hand, and start Orivon again')
      expect(item.byHand).not.toContain('Show the file')
      expect(item.byHand).toContain('stops listing')
      expect(item.byHand).not.toContain('Press again')
    }
  })

  it('says of a file that is not there any more that nothing has to be moved: starting Orivon again begins a new list', () => {
    for (const file of ['installed.json', 'grants.json', 'builtins.json'] as const) {
      const item = blockedItem(file, undefined, 'gone')
      expect(item.confirm).toBeUndefined()
      expect(item.byHand).toContain(`integrations/${file} is not there any more, so there is nothing to move. Quit Orivon and start it again: with no file there it begins a new list.`)
      expect(item.byHand).not.toContain('by hand')
      expect(item.byHand).not.toContain('not a file Orivon can read')
    }
    expect(blockedItem('installed.json', undefined, 'gone').byHand).toContain('A new list stops listing the integrations you installed')
  })

  it('says the file was moved once it was, whatever else is known of it', () => {
    expect(blockedItem('installed.json', 'installed.json.set-aside-1', 'unreadable')).toMatchObject({ movedTo: 'installed.json.set-aside-1', moved: expect.stringContaining('start it again') as string })
  })
})

describe('the words of a blocked file', () => {
  it('say what is kept, what stops, and the two ways out, for one file and for several, without leading with the other version', () => {
    const one = blockedWords(['installed.json'])
    expect(one).toBe('Orivon cannot use the list of integrations you installed (integrations/installed.json): another version of Orivon wrote it, or it is cut or damaged. Orivon leaves it as it is and writes nothing over it. The integrations you installed are left out of this run. An integration can be added only from an address on this computer, and it lasts for this run only; none can be removed, and no choice about the built-ins can be changed. To go on, open the version of Orivon that can read it, or start with a new list: Integrations, Health says how, and Orivon uses a new list after you quit it and start it again. A new list may forget the Account key pins and the records it kept for them.')
    const both = blockedWords(['installed.json', 'grants.json'])
    expect(both).toContain('the list of integrations you installed and the record of what you allowed each of them (integrations/installed.json and integrations/grants.json): another version of Orivon wrote them, or they are cut or damaged')
    expect(both).toContain('start with new lists')
    expect(both).not.toContain('Try again')
  })

  it('say that the built-ins run as shipped while builtins.json is blocked, and never that nothing changed', () => {
    const words = blockedWords(['builtins.json'])
    expect(words).toContain('run as Orivon ships them, so one you turned off may run until the list is mended')
    expect(words).not.toMatch(/nothing (has )?changed|no integration is changed/)
  })

  it('give a card for each file the full cost of a new list: what it stops listing and what it may forget', () => {
    for (const file of ['installed.json', 'grants.json', 'builtins.json'] as const) {
      const item = blockedItem(file)
      expect(item.path).toBe(`integrations/${file}`)
      expect(item.confirm).toContain(`integrations/${file}.set-aside-`)
      expect(item.confirm).toContain('stops listing')
      expect(item.confirm).toContain('may forget')
      expect(item.confirm).toContain('Press again')
    }
    expect(blockedItem('installed.json').confirm).toContain('Account key pins')
    expect(blockedItem('installed.json', 'installed.json.set-aside-1')).toMatchObject({ movedTo: 'installed.json.set-aside-1', moved: expect.stringContaining('start it again') })
  })
})
