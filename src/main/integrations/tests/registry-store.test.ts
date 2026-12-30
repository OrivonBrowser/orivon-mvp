import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { choiceOf, serializeInstalled } from '../entry-codec.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { Integration } from '../../../contracts/index.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { MAX_NAMESPACES } from '../../../loader/manifest/integration-values.js'
import { RegistryStore, RegistryStoreError, readInstalledEntries, readInstalledFile, readInstalledFileIfPresent, routableResolverRow } from '../registry-store.js'
import { LOOPBACK, builtIn, cryptoDeclaration, installed, profile, resolverDeclaration, seeded } from './support.js'

const quiet = (): void => {}
const filesIn = (userData: string): string[] => existsSync(join(userData, 'integrations')) ? readdirSync(join(userData, 'integrations')).sort() : []

function entriesFor () {
  const entries = seeded(
    builtIn('ens', 'name-resolution', '.eth'),
    installed(cryptoDeclaration('monero'), 'XMR_0_1'),
    installed(resolverDeclaration('sol', ['.sol']), '.sol')
  )
  return { entries, choices: entries.filter((entry) => entry.builtIn).map(choiceOf), installed: entries.filter((entry) => !entry.builtIn) }
}

describe('the registry files', () => {
  it('read as nothing when the profile has none', () => {
    expect(new RegistryStore(profile(), { writable: true, log: quiet }).load()).toEqual({ choices: [], installed: [], handBack: [] })
  })

  it('round-trip the choices for the built-ins and the installed rows, as two version 1 files', () => {
    const userData = profile()
    const { entries, choices, installed: rows } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    expect(filesIn(userData)).toEqual(['builtins.json', 'installed.json'])
    expect(JSON.parse(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8'))).toMatchObject({ version: 1 })
    expect(JSON.parse(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8'))).toMatchObject({ version: 1 })
    expect(new RegistryStore(userData, { writable: true, log: quiet }).load()).toEqual({ choices, installed: rows, handBack: [] })
  })

  it('are never written larger than they are read back, and stay as they were', () => {
    const userData = profile()
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    const { entries, choices, installed: rows } = entriesFor()
    store.save(choices, entries)
    // Each row holds its whole declaration, so a resolver of many long endings is as many copies of it.
    const endings = Array.from({ length: MAX_NAMESPACES }, (_, i) => `.${String(i).padStart(4, 'a')}${'x'.repeat(59)}`)
    const large = ['one', 'two'].flatMap((id) => seeded(installed(resolverDeclaration(id, endings), endings[0] as string)).flatMap((row) => row.builtIn ? [] : endings.map((key) => ({ ...row, key }))))
    expect(large).toHaveLength(MAX_NAMESPACES * 2)
    expect(() => { store.save(choices, [...entries, ...large]) }).toThrow(RegistryStoreError)
    expect(new RegistryStore(userData, { writable: true, log: quiet }).load()).toEqual({ choices, installed: rows, handBack: [] })
  })

  it('leave no temp file beside them', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    expect(filesIn(userData).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('are not written for a row offered from a loopback or plain-http origin, which holds until the browser quits', () => {
    const userData = profile()
    const entries = seeded(installed(cryptoDeclaration('local'), 'XMR_0_1', LOOPBACK), installed(cryptoDeclaration('plain'), 'XMR_0_1', 'http://plain.example'), installed(cryptoDeclaration('kept'), 'XMR_0_1'))
    new RegistryStore(userData, { writable: true, log: quiet }).save([], entries)
    expect(readInstalledEntries(userData).map((entry) => entry.id)).toEqual(['https://site.example#kept'])
  })

  it('write a file only when it changed', () => {
    const userData = profile()
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    const { entries, choices } = entriesFor()
    store.save(choices, entries)
    writeFileSync(join(userData, 'integrations', 'installed.json'), 'marker')
    store.save(choices, entries)
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toBe('marker')
    store.save(choices, entries.slice(0, 2))
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).not.toBe('marker')
  })

  it('keep an older form of a file until a change to what it holds, which writes the present form', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    const path = join(userData, 'integrations', 'installed.json')
    const older = JSON.stringify(JSON.parse(readFileSync(path, 'utf8')), null, 2)
    writeFileSync(path, older)
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    const loaded = store.load()
    store.save(loaded.choices, loaded.installed)
    expect(readFileSync(path, 'utf8')).toBe(older)
    store.save(loaded.choices, loaded.installed.slice(0, 1))
    expect(readFileSync(path, 'utf8')).toBe(serializeInstalled(loaded.installed.slice(0, 1)))
  })

  it('are written by the next save after a write that failed, and end with the last of two changes', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    store.load()
    writeFileSync(join(userData, 'integrations'), 'in the way')
    expect(() => { store.save(choices, entries) }).toThrow(RegistryStoreError)
    rmSync(join(userData, 'integrations'))
    store.save(choices, entries)
    expect(readInstalledEntries(userData)).toHaveLength(2)
    store.save(choices, entries.slice(0, 2))
    expect(readInstalledEntries(userData)).toHaveLength(1)
  })

  it('write nothing, not even a folder, when they are empty and were never there', () => {
    const userData = profile()
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    store.load()
    store.save([], [])
    expect(filesIn(userData)).toEqual([])
  })

  it('are only read by a private session, which writes nothing whatever it is given', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: false, log: quiet }).save(choices, entries)
    expect(filesIn(userData)).toEqual([])
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    const session = new RegistryStore(userData, { writable: false, log: quiet })
    expect(session.load().installed).toHaveLength(2)
    session.save([], [])
    expect(new RegistryStore(userData, { writable: true, log: quiet }).load().installed).toHaveLength(2)
  })

  it.each([
    ['text that is not JSON', '{not json'],
    ['a list', '[]'],
    ['a file of another version', JSON.stringify({ version: 2, entries: [] })],
    ['no version', JSON.stringify({ entries: [] })]
  ])('read as empty for %s, keep a copy of it, and are never written over', (_why, text) => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'installed.json'), text)
    const messages: string[] = []
    const store = new RegistryStore(userData, { writable: true, log: (message) => messages.push(message) })
    expect(store.load().installed).toEqual([])
    expect(store.blockedFiles).toEqual(['installed.json'])
    expect(readFileSync(join(userData, 'integrations', 'installed.json.corrupt'), 'utf8')).toBe(text)
    expect(messages.join('\n')).toContain('installed.json')
    const { entries, choices } = entriesFor()
    expect(() => { store.save(choices, entries) }).toThrow(RegistryStoreError)
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toBe(text)
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
  })

  it('are read by a reader that only looks without leaving a copy beside an unusable file', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'installed.json'), '{ not json')
    expect(readInstalledEntries(userData)).toEqual([])
    expect(filesIn(userData)).toEqual(['installed.json'])
  })

  it('carry the groups a private copy hands back, which a store reads and a reader answers and nothing here writes', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as object
    const text = JSON.stringify({ ...file, handBack: [{ type: 'crypto', key: 'BTC_0_1' }, { type: 'name-resolution', key: '.eth' }] })
    writeFileSync(path, text)
    const store = new RegistryStore(userData, { writable: false, log: quiet })
    expect(store.load().handBack).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(readInstalledFile(userData).handBack).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(readInstalledFile(userData).entries).toHaveLength(2)
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(readInstalledFile(profile())).toEqual({ entries: [], handBack: [] })
  })

  it('are read as nothing, and not as a profile with no rows, from a file that holds no list of rows', () => {
    const userData = profile()
    const path = join(userData, 'integrations', 'installed.json')
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(path, '{"version":1}')
    expect(readInstalledFile(userData)).toEqual({ entries: [], handBack: [] })
    expect(readInstalledFileIfPresent(userData)).toBeUndefined()
    expect(readFileSync(path, 'utf8')).toBe('{"version":1}')
    expect(existsSync(`${path}.corrupt`)).toBe(false)
    writeFileSync(path, '{"version":1,"entries":[]}')
    expect(readInstalledFileIfPresent(userData)).toEqual({ entries: [], handBack: [] })
  })

  it('read the rows that hold and keep a row that does not, as it is, saying how many', () => {
    const userData = profile()
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: unknown[] }
    writeFileSync(path, JSON.stringify({ ...file, entries: [...file.entries, { id: 'nonsense' }] }))
    const messages: string[] = []
    expect(new RegistryStore(userData, { writable: true, log: (message) => messages.push(message) }).load().installed).toHaveLength(2)
    expect(messages).toEqual(['[integrations] 1 installed rows this build cannot read are kept as the file has them'])
  })

  it('say whether installed.json was read whole: only a file that is absent or whole and kept in full says so', () => {
    const userData = profile()
    const read = (): boolean => { const store = new RegistryStore(userData, { writable: true, log: quiet }); store.load(); return store.readWhole }
    expect(read()).toBe(true)
    const { entries, choices } = entriesFor()
    new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries)
    expect(read()).toBe(true)
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: unknown[] }
    writeFileSync(path, JSON.stringify({ ...file, entries: [...file.entries, { id: 'nonsense' }] }))
    expect(read()).toBe(false)
    writeFileSync(path, '{ not json')
    expect(read()).toBe(false)
    writeFileSync(path, JSON.stringify({ version: 2, entries: [] }))
    expect(read()).toBe(false)
  })

  it('say it was not read whole when the file holds no list of rows, since no row of it was read', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    const path = join(userData, 'integrations', 'installed.json')
    const read = (): boolean => { const store = new RegistryStore(userData, { writable: true, log: quiet }); store.load(); return store.readWhole }
    writeFileSync(path, JSON.stringify({ version: 1 }))
    expect(read()).toBe(false)
    writeFileSync(path, JSON.stringify({ version: 1, entries: 'rows' }))
    expect(read()).toBe(false)
    writeFileSync(path, JSON.stringify({ version: 1, entries: [] }))
    expect(read()).toBe(true)
  })

  it('say it was not read whole when the file is too large to read', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [], padding: 'x'.repeat(8 * 1024 * 1024 + 1) }))
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    store.load()
    expect(store.readWhole).toBe(false)
  })

  it('refuse a change, naming the store, when the disk refuses it', () => {
    const userData = profile()
    writeFileSync(join(userData, 'integrations'), 'a file where the folder goes')
    const { entries, choices } = entriesFor()
    expect(() => { new RegistryStore(userData, { writable: true, log: quiet }).save(choices, entries) }).toThrow(RegistryStoreError)
  })

  it('are not written over when they are there and cannot be read', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations', 'installed.json'), { recursive: true })
    const store = new RegistryStore(userData, { writable: true, log: quiet })
    expect(store.load().installed).toEqual([])
    const { entries, choices } = entriesFor()
    expect(() => { store.save(choices, entries) }).toThrow(RegistryStoreError)
  })
})

describe('the resolver rows the router may be given', () => {
  const none = (): undefined => undefined
  /** The installed row of one name resolver (the registry adds the engine row of its group before it). */
  const resolverRow = (declaration: Integration, key: string): IntegrationEntry => {
    const row = seeded(installed(declaration, key)).find((entry) => !entry.builtIn)
    if (row === undefined) throw new Error('no row')
    return row
  }

  it('route a row in every state, off included, since a namespace is taken from DNS for the whole run', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    for (const state of ['on', 'ask', 'idle', 'off'] as const) expect(routableResolverRow({ ...base, state }, none)).toEqual({ routable: true })
  })

  it('refuse a row that is off for the reasons any row is refused', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    const off = { ...base, state: 'off' as const }
    expect(routableResolverRow(off, () => 'It was withdrawn.')).toEqual({ routable: false, why: 'it is revoked (It was withdrawn.)' })
    expect(routableResolverRow({ ...off, key: '.localhost' }, none)).toEqual({ routable: false, why: 'the name is reserved' })
  })

  it('say why a row of a resolver is refused, and nothing of a row that is not one', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    expect(routableResolverRow(base, none)).toEqual({ routable: true })
    expect(routableResolverRow({ ...base, type: 'crypto', key: 'XMR_0_1' }, none)).toEqual({ routable: false })
    const { declaration: _pinned, ...unpinned } = base
    expect(routableResolverRow(unpinned, none)).toEqual({ routable: false, why: 'it has no publisher to check against the revocation list' })
    expect(routableResolverRow(base, () => 'It was withdrawn.')).toEqual({ routable: false, why: 'it is revoked (It was withdrawn.)' })
    expect(routableResolverRow({ ...base, key: '.localhost' }, none)).toEqual({ routable: false, why: 'the name is reserved' })
    expect(routableResolverRow({ ...base, key: '.123' }, none)).toEqual({ routable: false, why: 'Orivon cannot route that name' })
  })

  it('passes a built-in resolver, the engine row and a row of a delegated domain or of every other name, as it passes an installed row of a name no one uses', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    const revoked = (): string => 'It was withdrawn.'
    for (const key of ['.eth', '.com', '*', '.ox']) {
      expect(routableResolverRow({ ...base, key, builtIn: true, id: 'builtin:ens' }, revoked), key).toEqual({ routable: true })
      expect(routableResolverRow({ ...base, key }, none), key).toEqual({ routable: true })
    }
    for (const key of ['.localhost', '.uk']) {
      expect(routableResolverRow({ ...base, key, builtIn: true, id: 'builtin:ens' }, none), key).toEqual({ routable: false, why: 'the name is reserved' })
    }
    const engine = seeded(engineRowOf('*'), engineRowOf('.eth'))
    for (const row of engine) expect(routableResolverRow(row, revoked), row.key).toEqual({ routable: true })
  })

  it('routes a row of a two-letter namespace no country has, and refuses one ISO 3166-1 holds', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    expect(routableResolverRow({ ...base, key: '.ox' }, none)).toEqual({ routable: true })
    for (const key of ['.uk', '.bl', '.zz']) expect(routableResolverRow({ ...base, key }, none)).toEqual({ routable: false, why: 'the name is reserved' })
  })
})
