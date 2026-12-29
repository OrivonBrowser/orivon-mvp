import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addExtension, setState } from '../../../integrations/registry-edit.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { HELD_FOR_RUN, blockedItem, blockedWords } from '../blocked-lists.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { ARM_MIN_MS } from '../new-list-desk.js'
import { removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { setAsideName } from '../set-aside-list.js'
import { LOOPBACK, ORIGIN, builtIn, installed, nodeDeclaration, profile } from './support.js'

const quiet = (): void => {}
const open = (userData: string, revocations?: RevocationList): IntegrationsService =>
  createIntegrationsService({ userData, privateSession: false, log: quiet, ...(revocations === undefined ? {} : { revocations }) })
const dirOf = (userData: string): string => join(userData, 'integrations')
const textOf = (userData: string, name: string): string => readFileSync(join(dirOf(userData), name), 'utf8')
const filesIn = (userData: string): string[] => readdirSync(dirOf(userData)).sort()
const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const MINE = nodeDeclaration('mine', ['IPFS_0_1'])
const local = (id = 'mine') => installed(nodeDeclaration(id, ['IPFS_0_1']), 'IPFS_0_1', LOOPBACK)
const kept = (id = 'mine') => installed(nodeDeclaration(id, ['IPFS_0_1']), 'IPFS_0_1')

const NEWER_ROWS = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const NEWER_CHOICES = JSON.stringify({ version: 2, entries: [] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })

function with_ (files: Readonly<Record<string, string>>): string {
  const userData = profile()
  mkdirSync(dirOf(userData), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dirOf(userData), name), text)
  return userData
}

describe('a change that records nothing, while a file of the registry cannot be used', () => {
  it.each([
    ['installed.json', { 'installed.json': NEWER_ROWS }],
    ['builtins.json', { 'builtins.json': NEWER_CHOICES }]
  ])('is made in memory when %s is a newer version\'s, and the files are as they were', (name, files) => {
    const userData = with_(files)
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    expect(service.blockedFiles()).toEqual([name])
    const result = service.install(local())
    expect(result.ok).toBe(true)
    expect(service.entries().map((entry) => entry.id)).toContain(`${LOOPBACK}#mine`)
    expect(textOf(userData, name)).toBe(Object.values(files)[0])
    expect(filesIn(userData)).toEqual([name, `${name}.corrupt`])
  })

  it('still refuses a row of a kept address, which a restart would have to read', () => {
    const service = open(with_({ 'installed.json': NEWER_ROWS }))
    expect(service.install(kept())).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('keeps the row of an extension, which no file records, and its switch', () => {
    const service = open(with_({ 'installed.json': NEWER_ROWS }))
    expect(service.change((rows) => addExtension(rows, { id: 'abcdefghijklmnopabcdefghijklmnop', name: 'A blocker', uses: [], installedAt: 1 })).ok).toBe(true)
    const row = service.entries().find((entry) => entry.type === 'extension')
    expect(row?.name).toBe('A blocker')
    expect(service.change((rows) => setState(rows, { id: row?.id ?? '', key: row?.key ?? '' }, 'off')).ok).toBe(true)
    expect(service.entries().find((entry) => entry.type === 'extension')?.state).toBe('off')
  })

  it('says beforehand what change would refuse, without changing anything', () => {
    const service = open(with_({ 'builtins.json': NEWER_CHOICES }))
    service.seedBuiltIns([IPFS])
    const before = service.entries()
    expect(service.wouldRefuse((rows) => setState(rows, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))).toBe('list-unreadable')
    expect(service.wouldRefuse((rows) => setState(rows, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'on'))).toBeUndefined()
    expect(service.entries()).toBe(before)
    expect(open(profile()).wouldRefuse((rows) => ({ ok: true, entries: rows }))).toBeUndefined()
  })
})

describe('the removal of a row, and the words about installs, while a file of the registry cannot be used', () => {
  const removal = (service: IntegrationsService): RemoveDeps =>
    ({ integrations: service, bundles: {} as never, registry: {} as never, use: {} as never, broker: {} as never, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })

  it('say that an address on this computer can still be added for this run, and that nothing can be removed', () => {
    const words = blockedWords(['installed.json'])
    expect(words).toContain('An integration can be added only from an address on this computer, and it lasts for this run only; none can be removed')
    expect(words).not.toContain('none can be added')
  })

  it('tells a row added in this run, which no file records, when it goes', async () => {
    const service = open(with_({ 'installed.json': NEWER_ROWS }))
    expect(service.install(local()).ok).toBe(true)
    const removed = await removeIntegration(removal(service), `${LOOPBACK}#mine`)
    expect(removed).toEqual({ ok: false, reason: 'list-unreadable', words: `${HELD_FOR_RUN} ${blockedWords(['installed.json'])}` })
    expect(HELD_FOR_RUN).toContain('gone when Orivon starts again')
    expect(service.entries().map((entry) => entry.id)).toContain(`${LOOPBACK}#mine`)
  })

  it('tells a row of a kept address the plain words, and an id the registry does not hold too', async () => {
    const userData = with_({})
    const first = open(userData)
    expect(first.install(kept()).ok).toBe(true)
    writeFileSync(join(dirOf(userData), 'builtins.json'), NEWER_CHOICES)
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['builtins.json'])
    const plain = { ok: false, reason: 'list-unreadable', words: blockedWords(['builtins.json']) }
    expect(await removeIntegration(removal(service), `${ORIGIN}#mine`)).toEqual(plain)
    expect(await removeIntegration(removal(service), `${ORIGIN}#absent`)).toEqual(plain)
  })
})

describe('what the readers of a Delete are told while installed.json cannot be used', () => {
  it('is that every site may hold a row and no principal can be told apart', () => {
    const service = open(with_({ 'installed.json': NEWER_ROWS }))
    expect(service.holdsUnreadable('https://anywhere.example')).toBe(true)
    expect(service.unreadPrincipalsOf('https://anywhere.example')).toEqual({ principals: [], unnamed: true })
    expect(service.loadedWholeFor('https://anywhere.example')).toBe(false)
  })

  it('is nothing of the kind while only builtins.json cannot be used', () => {
    const service = open(with_({ 'builtins.json': NEWER_CHOICES }))
    expect(service.holdsUnreadable('https://anywhere.example')).toBe(false)
    expect(service.unreadPrincipalsOf('https://anywhere.example')).toEqual({ principals: [], unnamed: false })
  })
})

describe('a revocation list that arrives while a file cannot be used', () => {
  const BAD = nodeDeclaration('bad', ['IPFS_0_1'])
  const list: RevocationList = { issued: 10, entries: [{ kind: 'hash', value: declarationHashOf(BAD), reason: 'It sent addresses away.' }] }

  it('turns the row off in memory only, and the files stay as they were', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([IPFS])
    expect(first.install(installed(BAD, 'IPFS_0_1')).ok).toBe(true)
    writeFileSync(join(dirOf(userData), 'builtins.json'), NEWER_CHOICES)
    const rows = textOf(userData, 'installed.json')
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    expect(service.blockedFiles()).toEqual(['builtins.json'])
    expect(service.setRevocations(list)).toBe(true)
    expect(service.entries().find((entry) => entry.id === `${ORIGIN}#bad`)?.state).toBe('off')
    expect(textOf(userData, 'installed.json')).toBe(rows)
    expect(textOf(userData, 'builtins.json')).toBe(NEWER_CHOICES)
  })
})

describe('Start with a new list', () => {
  const AT = Date.UTC(2026, 10, 6, 17, 0, 0)
  /** The two presses: the first arms, the second moves. */
  const press = (service: IntegrationsService, file: 'installed.json' | 'grants.json' | 'builtins.json', at = AT) => {
    expect(service.armNewList(file, at)).toBe(true)
    return service.startNewList(file, at + ARM_MIN_MS)
  }

  it('moves the file to a name that ends in the time, keeps its bytes and the copy, and changes nothing in this run', () => {
    const userData = with_({ 'installed.json': NEWER_ROWS })
    const service = open(userData)
    const moved = press(service, 'installed.json')
    expect(moved).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
    expect(moved.ok && readFileSync(join(dirOf(userData), moved.movedTo), 'utf8')).toBe(NEWER_ROWS)
    expect(filesIn(userData)).toEqual(['installed.json.corrupt', 'installed.json.set-aside-20261106T170000Z'])
    expect(readFileSync(join(dirOf(userData), 'installed.json.corrupt'), 'utf8')).toBe(NEWER_ROWS)
    // The stores were read once, at the start: this run is still the one that cannot use the list.
    expect(service.blockedFiles()).toEqual(['installed.json'])
    expect(service.install(kept())).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.blockedItems()).toEqual([blockedItem('installed.json', 'installed.json.set-aside-20261106T170000Z')])
    expect(service.blockedPath('installed.json')).toBe(join(dirOf(userData), 'installed.json.set-aside-20261106T170000Z'))
    expect(filesIn(userData)).toEqual(['installed.json.corrupt', 'installed.json.set-aside-20261106T170000Z'])
  })

  it('is used from the next start: no file is blocked and an install is made', () => {
    const userData = with_({ 'installed.json': NEWER_ROWS })
    expect(press(open(userData), 'installed.json').ok).toBe(true)
    const next = open(userData)
    expect(next.blockedFiles()).toEqual([])
    expect(next.install(kept()).ok).toBe(true)
    expect(JSON.parse(textOf(userData, 'installed.json'))).toMatchObject({ version: 1 })
    expect(readFileSync(join(dirOf(userData), 'installed.json.set-aside-20261106T170000Z'), 'utf8')).toBe(NEWER_ROWS)
  })

  it('answers the same name when it is pressed twice, and a name that is taken gets a number', () => {
    const userData = with_({ 'grants.json': NEWER_GRANTS })
    writeFileSync(join(dirOf(userData), setAsideName('grants.json', AT)), 'earlier')
    const service = open(userData)
    const first = press(service, 'grants.json')
    expect(first).toEqual({ ok: true, movedTo: 'grants.json.set-aside-20261106T170000Z-2' })
    expect(service.startNewList('grants.json', AT + 5000)).toEqual(first)
    expect(readFileSync(join(dirOf(userData), setAsideName('grants.json', AT)), 'utf8')).toBe('earlier')
  })

  it('makes the copy now when none stands beside the file, and keeps it under the name the start finds copies by', () => {
    const userData = with_({ 'installed.json': NEWER_ROWS })
    const service = open(userData)
    rmSync(join(dirOf(userData), 'installed.json.corrupt'))
    expect(press(service, 'installed.json')).toMatchObject({ ok: true })
    expect(textOf(userData, 'installed.json.corrupt')).toBe(NEWER_ROWS)
  })

  it('moves nothing that can be used', () => {
    const userData = with_({ 'builtins.json': NEWER_CHOICES })
    const service = open(userData)
    expect(service.startNewList('installed.json', AT)).toMatchObject({ ok: false, reason: 'not-blocked' })
    expect(service.blockedPath('installed.json')).toBeUndefined()
    expect(filesIn(userData)).toEqual(['builtins.json', 'builtins.json.corrupt'])
  })
})
