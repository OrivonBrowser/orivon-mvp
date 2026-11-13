import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { choiceOf } from '../entry-codec.js'
import { EMPTY_REVOCATIONS, REVOCATION_FORMAT, parseRevocations } from '../../../integrations/revocations.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { Integration } from '../../../contracts/index.js'
import { GrantStore } from '../grant-store.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { createIntegrationsService } from '../integrations-service.js'
import { RegistryStore, RegistryStoreError, claimedNamespacesOf, readInstalledEntries, readInstalledFile, readInstalledFileIfPresent, readInstalledNamespacesBeforeReady, routableResolverRow } from '../registry-store.js'
import { LOOPBACK, ORIGIN, builtIn, cryptoDeclaration, grantFor, installed, profile, resolverDeclaration, seeded } from './support.js'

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
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual([])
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

describe('the namespaces read before Electron is ready', () => {
  const save = (userData: string, ...rows: Array<Parameters<typeof installed>>): void => {
    const entries = seeded(...rows.map((row) => installed(...row)))
    new RegistryStore(userData, { writable: true, log: quiet }).save([], entries)
  }

  it('are the keys of the name-resolution rows, each once', () => {
    const userData = profile()
    save(userData, [resolverDeclaration('sol', ['.sol', '.bonk']), '.sol'], [resolverDeclaration('sol', ['.sol', '.bonk']), '.bonk'], [cryptoDeclaration('monero'), 'XMR_0_1'], [resolverDeclaration('other', ['.sol']), '.sol', 'https://other.example'])
    expect([...readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)].sort()).toEqual(['.bonk', '.sol'])
  })

  it('keep a row that is off, so switching it on later needs no restart', () => {
    const userData = profile()
    const entries = seeded(installed(resolverDeclaration('sol', ['.sol']), '.sol')).map((entry) => ({ ...entry, state: 'off' as const }))
    new RegistryStore(userData, { writable: true, log: quiet }).save([], entries)
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual(['.sol'])
  })

  it('leave out a row that is off and revoked, and say why only of the revoked one', () => {
    const userData = profile()
    const sol = resolverDeclaration('sol', ['.sol'])
    const entries = seeded(installed(sol, '.sol'), installed(resolverDeclaration('bonk', ['.bonk']), '.bonk')).map((entry) => ({ ...entry, state: 'off' as const }))
    new RegistryStore(userData, { writable: true, log: quiet }).save([], entries)
    const logged: string[] = []
    expect(readInstalledNamespacesBeforeReady(userData, listOf([{ kind: 'hash', value: declarationHashOf(sol) }]), (message) => { logged.push(message) })).toEqual(['.bonk'])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('.sol')
    expect(logged[0]).toContain('revoked')
  })

  it('leave out a row whose declaration was changed on disk, and read nothing from a file that is not usable', () => {
    const userData = profile()
    save(userData, [resolverDeclaration('sol', ['.sol']), '.sol'])
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<{ declaration: { namespaces: string[] } }> }
    file.entries.forEach((row) => { row.declaration.namespaces = ['.sol', '.com'] })
    writeFileSync(path, JSON.stringify(file))
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual([])
    writeFileSync(path, 'junk')
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual([])
    expect(readInstalledNamespacesBeforeReady(join(userData, 'nowhere'), EMPTY_REVOCATIONS)).toEqual([])
  })

  const listOf = (entries: Array<{ kind: 'hash' | 'origin', value: string }>): RevocationList => {
    const parsed = parseRevocations({ format: REVOCATION_FORMAT, issued: '2026-10-01T00:00:00Z', entries: entries.map((entry) => ({ ...entry, reason: 'It was withdrawn.' })) }, Date.now())
    if (!parsed.ok) throw new Error(parsed.reason)
    return parsed.list
  }

  it('leave out a row the revocation list turns off, by its declaration hash or by its site, and keep the rows beside it', () => {
    const userData = profile()
    const sol = resolverDeclaration('sol', ['.sol'])
    save(userData, [sol, '.sol'], [resolverDeclaration('bonk', ['.bonk']), '.bonk'], [resolverDeclaration('far', ['.far']), '.far', 'https://far.example'])
    expect([...readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)].sort()).toEqual(['.bonk', '.far', '.sol'])
    expect([...readInstalledNamespacesBeforeReady(userData, listOf([{ kind: 'hash', value: declarationHashOf(sol) }]))].sort()).toEqual(['.bonk', '.far'])
    expect([...readInstalledNamespacesBeforeReady(userData, listOf([{ kind: 'origin', value: 'https://far.example' }]))].sort()).toEqual(['.bonk', '.sol'])
    expect(readInstalledNamespacesBeforeReady(userData, listOf([{ kind: 'origin', value: ORIGIN }, { kind: 'origin', value: 'https://far.example' }]))).toEqual([])
  })

  it('leave out the reserved and unroutable ones on their own, never the list, since the value is a command-line switch', () => {
    const userData = profile()
    const hostile = ['.com', '.bl', '.localhost', '.lan', '.123', '.a-', '.onion', '.orivon', '.home', '.a,b', '.x EXCLUDE *', 'sol', '.UPPER']
    save(userData, ...hostile.map((namespace, index): Parameters<typeof installed> => [resolverDeclaration(`hostile${String(index)}`, [namespace]), namespace]), [resolverDeclaration('sol', ['.sol']), '.sol'])
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual(['.sol'])
  })

  it('leave out a name the internet answers, which a row may claim but the launch map never holds', () => {
    const userData = profile()
    save(userData, [resolverDeclaration('dot', ['.com', '*']), '.com'], [resolverDeclaration('dot', ['.com', '*']), '*'], [resolverDeclaration('sol', ['.sol']), '.sol'])
    expect(readInstalledNamespacesBeforeReady(userData, EMPTY_REVOCATIONS)).toEqual(['.sol'])
  })
})

describe('the namespaces a resolver row routes, at launch and while the browser runs', () => {
  const save = (userData: string, rows: Array<Parameters<typeof installed>>, states: Readonly<Record<string, IntegrationEntry['state']>> = {}): void => {
    const entries = seeded(...rows.map((row) => installed(...row))).map((entry) => ({ ...entry, state: states[entry.key] ?? entry.state }))
    new RegistryStore(userData, { writable: true, log: quiet }).save([], entries)
  }
  const none = (): undefined => undefined
  const revokedList = (entries: Array<{ kind: 'hash' | 'origin', value: string }>): RevocationList => {
    const parsed = parseRevocations({ format: REVOCATION_FORMAT, issued: '2026-10-01T00:00:00Z', entries: entries.map((entry) => ({ ...entry, reason: 'It was withdrawn.' })) }, Date.now())
    if (!parsed.ok) throw new Error(parsed.reason)
    return parsed.list
  }
  /** What the browser claims while it runs: the namespaces of the rows the service gives everything else, by the check it hands the claim. */
  const liveRead = (userData: string, list: RevocationList): readonly string[] => {
    const service = createIntegrationsService({ userData, privateSession: false, revocations: list, log: quiet })
    return claimedNamespacesOf(service.entries(), service.revocationOf)
  }
  const stop = (userData: string, declaration: Integration): void => {
    new GrantStore(userData, { writable: true, log: quiet }).put(grantFor(declaration, ORIGIN, { stopped: { reason: 'new-publisher', at: 1 } }))
  }

  it('agree for every state a row may be in, and for a row revoked, stopped, reserved, unroutable or its own site', () => {
    const userData = profile()
    const withdrawn = resolverDeclaration('withdrawn', ['.withdrawn'])
    const stopped = resolverDeclaration('stopped', ['.stoppedns'])
    const rows: Array<Parameters<typeof installed>> = [
      [resolverDeclaration('on', ['.onns']), '.onns'],
      [resolverDeclaration('ask', ['.askns']), '.askns'],
      [resolverDeclaration('off', ['.offns']), '.offns'],
      [withdrawn, '.withdrawn'],
      [stopped, '.stoppedns'],
      [resolverDeclaration('far', ['.far']), '.far', 'https://far.example'],
      [resolverDeclaration('reserved', ['.com']), '.com'],
      [resolverDeclaration('lan', ['.lan']), '.lan'],
      [resolverDeclaration('digits', ['.123']), '.123'],
      [resolverDeclaration('upper', ['.UPPER']), '.UPPER'],
      [cryptoDeclaration('monero'), 'XMR_0_1'],
      [resolverDeclaration('eth', ['.eth']), '.eth']
    ]
    save(userData, rows, { '.askns': 'ask', '.offns': 'off' })
    stop(userData, stopped)
    for (const list of [EMPTY_REVOCATIONS, revokedList([{ kind: 'hash', value: declarationHashOf(withdrawn) }]), revokedList([{ kind: 'origin', value: 'https://far.example' }])]) {
      expect(liveRead(userData, list)).toEqual(readInstalledNamespacesBeforeReady(userData, list))
    }
    expect([...liveRead(userData, EMPTY_REVOCATIONS)].sort()).toEqual(['.askns', '.eth', '.far', '.offns', '.onns', '.stoppedns', '.withdrawn'])
    expect(readInstalledEntries(userData).find((entry) => entry.key === '.stoppedns')?.state).toBe('on')
  })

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
    for (const key of ['.eth', '.com', '*', '.og']) {
      expect(routableResolverRow({ ...base, key, builtIn: true, id: 'builtin:ens' }, revoked), key).toEqual({ routable: true })
      expect(routableResolverRow({ ...base, key }, none), key).toEqual({ routable: true })
    }
    for (const key of ['.localhost', '.uk']) {
      expect(routableResolverRow({ ...base, key, builtIn: true, id: 'builtin:ens' }, none), key).toEqual({ routable: false, why: 'the name is reserved' })
    }
    const engine = seeded(engineRowOf('*'), engineRowOf('.eth'))
    for (const row of engine) expect(routableResolverRow(row, revoked), row.key).toEqual({ routable: true })
  })

  it('never hands the address table a name the internet answers, whoever claims it', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    const rows = ['.sol', '.com', '*', '.dev'].map((key) => ({ ...base, key }))
    expect(claimedNamespacesOf(rows, none)).toEqual(['.sol'])
    expect(claimedNamespacesOf([{ ...base, key: '.eth', builtIn: true }], none)).toEqual([])
  })

  it('routes a row of a two-letter namespace no country has, and refuses one ISO 3166-1 holds', () => {
    const base = resolverRow(resolverDeclaration('sol', ['.sol']), '.sol')
    expect(routableResolverRow({ ...base, key: '.og' }, none)).toEqual({ routable: true })
    for (const key of ['.uk', '.bl', '.zz']) expect(routableResolverRow({ ...base, key }, none)).toEqual({ routable: false, why: 'the name is reserved' })
    expect(claimedNamespacesOf([{ ...base, key: '.og' }, { ...base, key: '.uk' }], none)).toEqual(['.og'])
  })

  it('claim each namespace once, in the order the rows are, and none for rows that are not routable', () => {
    const [sol, bonk, same] = seeded(installed(resolverDeclaration('sol', ['.sol', '.bonk']), '.sol'), installed(resolverDeclaration('sol', ['.sol', '.bonk']), '.bonk'), installed(resolverDeclaration('other', ['.sol']), '.sol', 'https://other.example')).filter((entry) => !entry.builtIn)
    if (sol === undefined || bonk === undefined || same === undefined) throw new Error('no rows')
    expect(claimedNamespacesOf([sol, bonk, same], none)).toEqual(['.sol', '.bonk'])
    expect(claimedNamespacesOf([sol, bonk, same], (entry) => entry.key === '.sol' ? 'It was withdrawn.' : undefined)).toEqual(['.bonk'])
    expect(claimedNamespacesOf([], none)).toEqual([])
  })
})
