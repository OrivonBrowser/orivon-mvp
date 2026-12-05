import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { GrantStore, GrantStoreError, grantOf, parseGrants, readStoredGrants } from '../grant-store.js'
import { MAX_ROWS } from '../entry-codec.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { LOOPBACK, OTHER_ORIGIN, cryptoDeclaration, grantFor, profile } from './support.js'

const quiet = (): void => {}
const file = (userData: string): string => join(userData, 'integrations', 'grants.json')
const monero = cryptoDeclaration('monero')
const stored = (grant: object): Record<string, unknown> => JSON.parse(JSON.stringify(grant)) as Record<string, unknown>

describe('the record of what a person accepted', () => {
  it('is kept per principal in grants.json, version 1, and read back by another store', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const grant = grantFor(monero, undefined, { bundleHash: 'sha256:abc', conformance: { passed: 3, ran: 3, skipped: 1, failed: [], answered: 2, at: 9 }, providerOverrides: { ETH_NET_0_1_READONLY: 'builtin:helios' }, scope: { origin: 'https://site.example' } })
    store.put(grant)
    expect(JSON.parse(readFileSync(file(userData), 'utf8'))).toMatchObject({ version: 1 })
    const again = new GrantStore(userData, { writable: true, log: quiet })
    expect(again.get(grant.principal)).toEqual(grant)
    expect(again.list()).toEqual([grant])
  })

  it('keeps how an Address list described itself, and drops a record whose pins are not text', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const grant = grantFor(monero, undefined, { listPins: { ETH_0_1: '["derivation","m/44\'/60\'/0\'/1/{i}",null]' } })
    store.put(grant)
    expect(new GrantStore(userData, { writable: true, log: quiet }).get(grant.principal)?.listPins).toEqual(grant.listPins)
    expect(grantOf({ ...JSON.parse(JSON.stringify(grant)), listPins: { ETH_0_1: 3 } })).toBeNull()
  })

  it('is replaced by a later record of the same principal and forgotten by delete, which says whether it forgot anything', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const first = grantFor(monero)
    store.put(first)
    store.put({ ...first, grantedAt: 99 })
    expect(store.list().map((grant) => grant.grantedAt)).toEqual([99])
    expect(store.delete(first.principal)).toBe(true)
    expect(store.delete(first.principal)).toBe(false)
    expect(new GrantStore(userData, { writable: true, log: quiet }).list()).toEqual([])
  })

  it('tells a listener which principal changed, after the change, until it is removed', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    const heard: string[] = []
    const stop = store.onChange((principal) => { heard.push(`${principal} ${String(store.get(principal) !== undefined)}`) })
    const grant = grantFor(monero)
    store.put(grant)
    store.delete(grant.principal)
    stop()
    store.put(grant)
    expect(heard).toEqual([`${grant.principal} true`, `${grant.principal} false`])
  })

  it('is refused for a principal its origin and declaration do not make', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    expect(() => { store.put({ ...grantFor(monero), principal: integrationPrincipal(OTHER_ORIGIN, 'monero') ?? '' }) }).toThrow(GrantStoreError)
    expect(store.list()).toEqual([])
  })

  it('is never written for an integration offered from a loopback or plain-http origin, which is held until the browser quits', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const local = grantFor(monero, LOOPBACK)
    store.put(local)
    expect(store.get(local.principal)).toEqual(local)
    expect(existsSync(file(userData))).toBe(false)
    const kept = grantFor(cryptoDeclaration('kept'))
    store.put(kept)
    expect(readStoredGrants(userData).map((grant) => grant.principal)).toEqual([kept.principal])
  })

  it('is read by a private session, which keeps every change in memory and writes nothing', () => {
    const userData = profile()
    const grant = grantFor(monero)
    new GrantStore(userData, { writable: true, log: quiet }).put(grant)
    const before = readFileSync(file(userData), 'utf8')
    const session = new GrantStore(userData, { writable: false, log: quiet })
    expect(session.get(grant.principal)).toEqual(grant)
    session.put({ ...grant, grantedAt: 50 })
    session.put(grantFor(cryptoDeclaration('another')))
    expect(session.list()).toHaveLength(2)
    expect(session.delete(grant.principal)).toBe(true)
    expect(readFileSync(file(userData), 'utf8')).toBe(before)
    expect(readdirSync(join(userData, 'integrations'))).toEqual(['grants.json'])
  })

  it('writes nothing in a private session whose folder holds no record', () => {
    const userData = profile()
    new GrantStore(userData, { writable: false, log: quiet }).put(grantFor(monero))
    expect(existsSync(join(userData, 'integrations'))).toBe(false)
  })

  it.each([
    ['text that is not JSON', 'nope'],
    ['a file of another version', JSON.stringify({ version: 2, grants: [] })]
  ])('reads as empty for %s, keeps a copy of it, and is not written over', (_why, text) => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(file(userData), text)
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.list()).toEqual([])
    expect(readFileSync(`${file(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(() => { store.put(grantFor(monero)) }).toThrow(GrantStoreError)
    expect(readFileSync(file(userData), 'utf8')).toBe(text)
  })

  it('is not written over when it is there and cannot be read', () => {
    const userData = profile()
    mkdirSync(file(userData), { recursive: true })
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(() => { store.put(grantFor(monero)) }).toThrow(GrantStoreError)
    expect(store.list()).toEqual([])
  })

  it('changes nothing when the disk refuses the change', () => {
    const userData = profile()
    writeFileSync(join(userData, 'integrations'), 'a file where the folder goes')
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(() => { store.put(grantFor(monero)) }).toThrow(GrantStoreError)
    expect(store.list()).toEqual([])
  })
})

describe('a stored record', () => {
  const good = stored(grantFor(monero, undefined, { bundleHash: 'sha256:abc', conformance: { passed: 1, ran: 1, skipped: 0, failed: [], answered: 1, at: 1 } }))

  it('reads back whole', () => {
    expect(grantOf(good)).toEqual(good)
  })

  it.each<[string, (record: Record<string, unknown>) => void]>([
    ['a principal another origin makes', (record) => { record.principal = integrationPrincipal(OTHER_ORIGIN, 'monero') }],
    ['an id that is not valid', (record) => { record.declarationId = 'Not Valid'; record.principal = 'integration:https://site.example#Not Valid' }],
    ['a type that is not one', (record) => { record.type = 'wallet' }],
    ['a scope that is neither the browser nor a site', (record) => { record.scope = 'everywhere' }],
    ['a scope naming something that is not an origin', (record) => { record.scope = { origin: 'site' } }],
    ['a hash that is not a hash', (record) => { record.declarationHash = 'x' }],
    ['a bundle hash with a space in it', (record) => { record.bundleHash = 'sha256: abc' }],
    ['a time that is not a number', (record) => { record.grantedAt = 'now' }],
    ['grants that are not a list', (record) => { record.grants = {} }],
    ['a grant with a negative risk', (record) => { record.grants = [{ id: 'crypto', risk: -1, optional: false, on: true }] }],
    ['a grant that is on as a word', (record) => { record.grants = [{ id: 'crypto', risk: 1, optional: false, on: 'yes' }] }],
    ['a use of a code that does not parse', (record) => { record.uses = [{ code: 'score', groups: ['read'] }] }],
    ['a use of a group that is not a name', (record) => { record.uses = [{ code: 'ETH_NET_0_1_READONLY', groups: ['Not A Group'] }] }],
    ['an override for a code that does not parse', (record) => { record.providerOverrides = { score: 'builtin:x' } }],
    ['an override to something that is not an id', (record) => { record.providerOverrides = { ETH_NET_0_1_READONLY: 4 } }],
    ['a conformance report that is missing a count', (record) => { record.conformance = { passed: 1, ran: 1, failed: [], at: 1 } }],
    ['a conformance report whose failures are not failures', (record) => { record.conformance = { passed: 0, ran: 1, skipped: 0, answered: 0, at: 1, failed: ['x'] } }]
  ])('is dropped for %s', (_why, spoil) => {
    const record = stored(good)
    spoil(record)
    expect(grantOf(record)).toBeNull()
  })

  it.each([null, 'x', 4, [], {}])('is dropped when the item is %j', (item) => {
    expect(grantOf(item)).toBeNull()
  })

  it('is counted when dropped, and a second record of one principal is dropped as a repeat', () => {
    const read = parseGrants([good, { nope: true }, good])
    expect(read.grants).toHaveLength(1)
    expect(read.dropped).toBe(2)
    expect(parseGrants('x')).toEqual({ grants: [], indexes: [], dropped: 0, unread: [], past: 0 })
  })
})

describe('the publisher and the stop a record carries', () => {
  const owner = `0x${'a'.repeat(40)}`

  it('keeps the publisher the person accepted and the stop that waits for them, and reads both back', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const grant = grantFor(monero, undefined, { publisher: { kind: 'owner', owner, key: 'k1' }, stopped: { reason: 'new-publisher', at: 5, seen: { kind: 'owner', owner: `0x${'b'.repeat(40)}` } } })
    store.put(grant)
    expect(new GrantStore(userData, { writable: true, log: quiet }).get(grant.principal)).toEqual(grant)
  })

  it('keeps the stop of an update that could not be put back as it keeps the others', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const grant = grantFor(monero, undefined, { stopped: { reason: 'update-undone', at: 7 } })
    store.put(grant)
    expect(new GrantStore(userData, { writable: true, log: quiet }).get(grant.principal)).toEqual(grant)
    expect(store.stopped().has(grant.principal)).toBe(true)
  })

  it('reads a publisher and a stop stored when an account\'s publisher was kind `ens` as kind `owner`', () => {
    const grant = grantFor(monero, undefined, { publisher: { kind: 'owner', owner, key: 'k1' }, stopped: { reason: 'new-publisher', at: 5, seen: { kind: 'owner', owner: `0x${'b'.repeat(40)}` } } })
    const stored = JSON.parse(JSON.stringify(grant)) as { publisher: { kind: string }, stopped: { seen: { kind: string } } }
    stored.publisher.kind = 'ens'
    stored.stopped.seen.kind = 'ens'
    expect(grantOf(stored)).toEqual(grant)
  })

  it('names the principals that wait, the same set until a record changes, and none for a record with no stop', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    const waiting = grantFor(monero, undefined, { stopped: { reason: 'not-recorded', at: 1 } })
    const other = grantFor(cryptoDeclaration('other', ['BTC_0_1']))
    store.put(waiting)
    store.put(other)
    const first = store.stopped()
    expect([...first]).toEqual([waiting.principal])
    expect(store.stopped()).toBe(first)
    const { stopped: _stopped, ...cleared } = waiting
    store.put(cleared)
    expect(store.stopped().size).toBe(0)
  })

  it('keeps several records in one write, or none of them', () => {
    const userData = profile()
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const first = grantFor(monero)
    const second = grantFor(cryptoDeclaration('other', ['BTC_0_1']))
    store.putAll([first, second])
    expect(new GrantStore(userData, { writable: true, log: quiet }).list()).toHaveLength(2)
    const moved = { ...first, bundleHash: 'sha256:new' }
    expect(() => store.putAll([moved, { ...second, principal: first.principal.replace(/.$/, 'x') as typeof second.principal }])).toThrow()
    expect(store.get(first.principal)?.bundleHash).toBeUndefined()
  })

  it('reads a principal as stopped while the disk refuses its stop, until a record is kept for it', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    const grant = grantFor(monero)
    store.put(grant)
    store.forceStopped(grant.principal, 'new-publisher')
    expect(store.stopped().has(grant.principal)).toBe(true)
    expect(store.forcedStop(grant.principal)).toBe('new-publisher')
    store.put(grant)
    expect(store.stopped().has(grant.principal)).toBe(false)
    expect(store.forcedStop(grant.principal)).toBeUndefined()
  })

  it('keeps a principal stopped in memory for an update taken back through every write of its record, and ends that stop only when the record is forgotten', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    const grant = grantFor(monero)
    store.put(grant)
    store.forceStopped(grant.principal, 'update-undone')
    store.put(grant)
    store.putAll([{ ...grant, grantedAt: 9 }])
    expect(store.stopped().has(grant.principal)).toBe(true)
    expect(store.forcedStop(grant.principal)).toBe('update-undone')
    expect(store.delete(grant.principal)).toBe(true)
    expect(store.stopped().has(grant.principal)).toBe(false)
    expect(store.forcedStop(grant.principal)).toBeUndefined()
  })

  it('keeps the reason of a stop held for an update taken back when another reason is forced after it, and reads the other reason when it comes first', () => {
    const store = new GrantStore(profile(), { writable: true, log: quiet })
    const grant = grantFor(monero)
    store.put(grant)
    store.forceStopped(grant.principal, 'update-undone')
    store.forceStopped(grant.principal, 'new-publisher')
    expect(store.forcedStop(grant.principal)).toBe('update-undone')
    expect(store.stopped().has(grant.principal)).toBe(true)
    const other = grantFor(monero, undefined, { grantedAt: 8 })
    const later = new GrantStore(profile(), { writable: true, log: quiet })
    later.put(other)
    later.forceStopped(other.principal, 'new-publisher')
    later.forceStopped(other.principal, 'update-undone')
    expect(later.forcedStop(other.principal)).toBe('update-undone')
  })

  it('drops a record whose publisher or stop is not what this build writes', () => {
    const base = stored(grantFor(monero))
    expect(grantOf({ ...base, publisher: { kind: 'owner', owner: 'a'.repeat(91) } })).toBeNull()
    expect(grantOf({ ...base, publisher: 'someone' })).toBeNull()
    expect(grantOf({ ...base, stopped: { reason: 'tired', at: 1 } })).toBeNull()
    expect(grantOf({ ...base, stopped: { reason: 'new-publisher' } })).toBeNull()
    expect(grantOf({ ...base, stopped: { reason: 'new-publisher', at: 1, seen: { kind: 'owner', owner: '' } } })).toBeNull()
  })

  it('keeps the manifest version the declaration was read from, and reads a record without one, or with one it cannot print, as one with no version', () => {
    const userData = profile()
    new GrantStore(userData, { writable: true, log: quiet }).put(grantFor(monero, undefined, { version: '0.1.0' }))
    expect(new GrantStore(userData, { writable: true, log: quiet }).list()[0]?.version).toBe('0.1.0')
    expect(JSON.parse(readFileSync(file(userData), 'utf8')).grants[0].version).toBe('0.1.0')
    const base = stored(grantFor(monero))
    expect(grantOf(base)).not.toHaveProperty('version')
    for (const version of ['', ' 1.0.0', 'x'.repeat(257), '1.0.0\n', 4, null, {}]) expect(grantOf({ ...base, version })).toEqual(base)
  })

  it('reads a record written before a publisher was recorded as one with no baseline', () => {
    const record = grantOf(stored(grantFor(monero)))
    expect(record).not.toBeNull()
    expect(record?.publisher).toBeUndefined()
    expect(record?.stopped).toBeUndefined()
  })
})

describe('the records a file lists past the cap', () => {
  afterEach(() => { setProblemNoter(() => undefined) })
  const CAP = MAX_ROWS
  const records = (count: number): IntegrationGrant[] => Array.from({ length: count }, (_, index) => grantFor(monero, `https://s${String(index)}.example`))
  const grantsOf = (userData: string): Array<{ principal: string }> => (JSON.parse(readFileSync(file(userData), 'utf8')) as { grants: Array<{ principal: string }> }).grants

  /** A profile whose grants.json lists `all` in order, the first with a member this build does not know. */
  function listing (all: readonly IntegrationGrant[]): string {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(file(userData), JSON.stringify({ version: 1, grants: all.map((grant, index) => index === 0 ? { ...grant, future: { a: [1, 2] } } : grant) }))
    return userData
  }

  it('are not read: the newest 1024 are, and a save writes every one back, the older ones first as the file has them', () => {
    const all = records(CAP + 76)
    const userData = listing(all)
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.list().map((grant) => grant.principal)).toEqual(all.slice(76).map((grant) => grant.principal))
    expect(store.get(all[0]?.principal ?? '')).toBeUndefined()
    store.put({ ...all[CAP + 75]!, grantedAt: 99 })
    const text = readFileSync(file(userData), 'utf8')
    expect(text.startsWith(`{"version":1,"grants":[${JSON.stringify({ ...all[0], future: { a: [1, 2] } })},${JSON.stringify(all[1])}`)).toBe(true)
    expect(grantsOf(userData).map((grant) => grant.principal)).toEqual(all.map((grant) => grant.principal))
  })

  it('never act, and are held for their principal: no second record is given beside one', () => {
    const all = records(CAP + 2)
    const userData = listing(all)
    const store = new GrantStore(userData, { writable: true, log: quiet })
    const [first] = all
    if (first === undefined) throw new Error('no records')
    expect(store.get(first.principal)).toBeUndefined()
    expect(store.holdsUnreadableId(`${first.origin}#${first.declarationId}`)).toBe(true)
    expect(store.unreadPrincipalsOf(first.origin).principals).toEqual([first.principal])
    expect(() => { store.put({ ...first, grantedAt: 5 }) }).toThrow(GrantStoreError)
    expect(grantsOf(userData)).toHaveLength(CAP + 2)
  })

  it('tell the report, in fixed words, the records this build cannot read from the readable ones past the cap, as installed.json does', () => {
    const noted: Array<{ code: string | undefined, summary: string }> = []
    setProblemNoter((problem) => { noted.push({ code: problem.code, summary: problem.summary }); return 'note' })
    const userData = listing(records(CAP + 2))
    writeFileSync(file(userData), readFileSync(file(userData), 'utf8').replace('"grants":[', '"grants":[{"principal":"nothing","type":"teleport"},'))
    new GrantStore(userData, { writable: true, log: quiet }).list()
    expect(noted).toEqual([
      { code: 'kept-grants', summary: 'Orivon kept 1 saved integration permission record it cannot read, as the file has it.' },
      { code: 'grants-past-cap', summary: 'Orivon kept 2 older saved integration permission records past the most it reads, as the file has them, and they do not act.' }
    ])
  })

  it('say nothing to the report when the file holds none of either', () => {
    const noted: unknown[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    new GrantStore(listing(records(3)), { writable: true, log: quiet }).list()
    expect(noted).toEqual([])
  })

  it('tell, in the log, the records this build cannot read from the readable ones past the cap', () => {
    const logged: string[] = []
    const userData = listing(records(CAP + 2))
    writeFileSync(file(userData), readFileSync(file(userData), 'utf8').replace('"grants":[', '"grants":[{"principal":"nothing","type":"teleport"},'))
    new GrantStore(userData, { writable: true, log: (message) => { logged.push(message) } }).list()
    expect(logged).toEqual([
      '[integrations] 1 grant records this build cannot read are kept as the file has them',
      `[integrations] 2 older grant records are past the ${String(CAP)} this build reads, and are kept as the file has them and do not act`
    ])
  })
})
