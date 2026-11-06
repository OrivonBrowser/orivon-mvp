import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ACCOUNT_SPECIFIC_GRANTS, createAccountSpecificGrants } from '../account-specific-grant.js'
import type { AccountSpecificGrant } from '../account-specific-grant.js'

const SITE = 'https://token-site.eth'
const OTHER = 'https://other-site.eth'
const TOKEN = `integration:${SITE}#token`
const FUTURE = `integration:${SITE}#future`
const HASH = 'a'.repeat(64)

const grant = (extra: Partial<AccountSpecificGrant> = {}): AccountSpecificGrant =>
  ({ principal: TOKEN, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin:orivon-mnemonic', accountId: 'main', label: 'Main account' }, duration: 'remembered', givenUnder: 'checked', ...extra })
const fileIn = (): string => join(mkdtempSync(join(tmpdir(), 'orivon-acct-kept-')), 'integrations', 'account-specific.json')

/** A record a newer build or a hand edit could have left: spaced, numbered and keyed as JSON.stringify never writes it. */
const UNREAD = `{ "principal": "${FUTURE}",  "origin": "${SITE}", "declarationHash": "${HASH}", "account": { "id": 7.0 }, "scope": "all", "big": 12345678901234567890 }`
const NOT_AN_OBJECT = '"a stray text"'
const OTHER_GRANT = grant({ principal: `integration:${OTHER}#token`, origin: OTHER })

const quiet = (): void => {}
afterEach(() => { vi.restoreAllMocks() })
const silence = (): void => {
  vi.spyOn(console, 'warn').mockImplementation(quiet)
  vi.spyOn(console, 'error').mockImplementation(quiet)
}

const recordText = (value: AccountSpecificGrant): string => JSON.stringify((({ duration: _duration, ...rest }) => rest)(value))

/** A file that holds `texts` in order as written, spaced as a hand edit leaves it. */
function writeGrants (path: string, texts: readonly string[], top = ''): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `{"version":1,\n "grants":[${texts.join(',\n  ')}]${top}}`)
}

describe('an Account (specific) grant record this build cannot read', () => {
  it('is in the file byte for byte after a grant is added and saved, and stays in its place', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), UNREAD, NOT_AN_OBJECT])
    const store = createAccountSpecificGrants(path)
    expect(store.all().map((each) => each.principal)).toEqual([TOKEN])
    store.grant(OTHER_GRANT)
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(UNREAD)
    expect(text).toContain(NOT_AN_OBJECT)
    expect(text.indexOf(TOKEN)).toBeLessThan(text.indexOf(FUTURE))
    expect(text.indexOf(NOT_AN_OBJECT)).toBeLessThan(text.indexOf(OTHER))
    expect(createAccountSpecificGrants(path).all().map((each) => each.principal)).toEqual([TOKEN, OTHER_GRANT.principal])
  })

  it('never grants anything: it is not listed, found by origin, or answered for its principal', () => {
    silence()
    const path = fileIn()
    writeGrants(path, [UNREAD])
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toEqual([])
    expect(store.ofOrigin(SITE)).toEqual([])
    expect(store.get(FUTURE, SITE, HASH)).toBeUndefined()
  })

  it('is not given a second grant of its principal and site, and the file is unchanged', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [UNREAD])
    const before = readFileSync(path, 'utf8')
    const store = createAccountSpecificGrants(path)
    expect(store.grant(grant({ principal: FUTURE }))).toBe(false)
    expect(store.get(FUTURE, SITE, HASH)).toBeUndefined()
    await store.flush()
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it('is not forgotten by a switch, a Delete of the site, a removal of the integration or Clear data, and the file keeps it', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), UNREAD])
    const store = createAccountSpecificGrants(path)
    expect(store.revoke(FUTURE, SITE)).toBe(false)
    store.dropPrincipal(FUTURE)
    expect(store.forgetOrigin(SITE)).toBe(1)
    store.grant(OTHER_GRANT)
    expect(store.forgetAll()).toBe(1)
    await store.flush()
    expect(readFileSync(path, 'utf8')).toContain(UNREAD)
    expect(createAccountSpecificGrants(path).all()).toEqual([])
  })

  it('keeps the keys of a readable record and of the file that this build does not know through a change of another record', async () => {
    silence()
    const path = fileIn()
    const mine = recordText(grant()).slice(0, -1)
    writeGrants(path, [`${mine},"note": { "a": 1.50 },"scope":[ 1, 2.0 ]}`], ',\n "future":{ "b": 2.0 }')
    const store = createAccountSpecificGrants(path)
    store.grant(OTHER_GRANT)
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('"note":{ "a": 1.50 }')
    expect(text).toContain('"scope":[ 1, 2.0 ]')
    expect(text).toContain('"future":{ "b": 2.0 }')
    expect(createAccountSpecificGrants(path).all()).toHaveLength(2)
  })

  it('drops the keys of a record that the person granted anew for another declaration', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [`${recordText(grant()).slice(0, -1)},"note":{ "a": 1.50 }}`])
    const store = createAccountSpecificGrants(path)
    store.grant(grant({ declarationHash: 'c'.repeat(64) }))
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain('"note"')
  })

  it('past the limit is kept, not read, and not lost by a save: the oldest give way to the newest', async () => {
    silence()
    const path = fileIn()
    const many = Array.from({ length: MAX_ACCOUNT_SPECIFIC_GRANTS + 3 }, (_unused, at) => {
      const origin = `https://s${String(at)}.example`
      return recordText(grant({ principal: `integration:${origin}#t`, origin }))
    })
    writeGrants(path, many)
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toHaveLength(MAX_ACCOUNT_SPECIFIC_GRANTS)
    expect(store.get('integration:https://s0.example#t', 'https://s0.example', HASH)).toBeUndefined()
    expect(store.get('integration:https://s2002.example#t', 'https://s2002.example', HASH)).toBeDefined()
    store.revoke('integration:https://s2002.example#t', 'https://s2002.example')
    await store.flush()
    const saved = (JSON.parse(readFileSync(path, 'utf8')) as { grants: Array<{ origin: string }> }).grants
    expect(saved).toHaveLength(MAX_ACCOUNT_SPECIFIC_GRANTS + 2)
    expect(saved.slice(0, 3).map((each) => each.origin)).toEqual(['https://s0.example', 'https://s1.example', 'https://s2.example'])
  })

  it('is counted by the log, which names no record, principal or key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(quiet)
    const path = fileIn()
    writeGrants(path, [UNREAD, NOT_AN_OBJECT, recordText(grant())])
    createAccountSpecificGrants(path).all()
    const lines = warn.mock.calls.map((call) => String(call[0]))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('2')
    expect(lines[0]).not.toMatch(/token-site|future|big/)
  })
})

describe('an Account (specific) grants file this build cannot read as a whole', () => {
  it.each([
    ['is not JSON', '{ not json'],
    ['is another version', JSON.stringify({ version: 9, grants: [grant()] })],
    ['holds no list of grants', JSON.stringify({ version: 1, grants: {} })]
  ])('is copied beside itself when it %s, and the grants start empty', async (_name, text) => {
    silence()
    const path = fileIn()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toEqual([])
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
    store.grant(grant())
    await store.flush()
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
    expect(createAccountSpecificGrants(path).all()).toHaveLength(1)
  })

  it('is not written over when no copy can be made: a grant holds for this run, and the file is as it was', async () => {
    silence()
    const path = fileIn()
    mkdirSync(`${path}.corrupt`, { recursive: true })
    writeFileSync(path, '{ not json')
    const store = createAccountSpecificGrants(path)
    expect(store.grant(grant())).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)).toBeDefined()
    await store.flush()
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
    expect(readdirSync(dirname(path)).sort()).toEqual(['account-specific.json', 'account-specific.json.corrupt'])
  })

  it('is not written over when it cannot be read, as a file too large to read: a grant holds for this run, and the file is as it was', async () => {
    silence()
    const path = fileIn()
    mkdirSync(dirname(path), { recursive: true })
    const large = 'x'.repeat(8 * 1024 * 1024 + 1)
    writeFileSync(path, large)
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toEqual([])
    expect(store.grant(grant())).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)).toBeDefined()
    await store.flush()
    expect(readFileSync(path, 'utf8') === large).toBe(true)
    expect(readdirSync(dirname(path))).toEqual(['account-specific.json'])
  })
})

describe('a grant record this build can read but keeps', () => {
  const DUPLICATE = recordText(grant({ account: { entryId: 'builtin:orivon-mnemonic', accountId: 'second', label: 'Second account' } }))
  const manyOf = (count: number): string[] => Array.from({ length: count }, (_unused, at) => {
    const origin = `https://s${String(at)}.example`
    return recordText(grant({ principal: `integration:${origin}#t`, origin }))
  })
  const restart = (path: string): AccountSpecificGrant[] => [...createAccountSpecificGrants(path).all()]

  it('is taken back with the grant it repeats: a switch off does not bring the duplicate back live at the next start', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), DUPLICATE, UNREAD])
    const store = createAccountSpecificGrants(path)
    expect(store.revoke(TOKEN, SITE)).toBe(true)
    await store.flush()
    expect(restart(path)).toEqual([])
    expect(readFileSync(path, 'utf8')).toContain(UNREAD)
    expect(readFileSync(path, 'utf8')).not.toContain('second')
  })

  it('is taken back by Clear data when it lies past the limit: none of the oldest comes back live', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [...manyOf(MAX_ACCOUNT_SPECIFIC_GRANTS + 3), UNREAD])
    const store = createAccountSpecificGrants(path)
    expect(store.forgetAll()).toBe(MAX_ACCOUNT_SPECIFIC_GRANTS)
    await store.flush()
    expect(restart(path)).toEqual([])
    expect(readFileSync(path, 'utf8')).toContain(UNREAD)
  })

  it('is taken back by the Delete of its site and no other site: the duplicates and the oldest of the site go, the others stay', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), DUPLICATE, recordText(OTHER_GRANT), recordText({ ...OTHER_GRANT, account: { ...OTHER_GRANT.account, accountId: 'dup' } })])
    const store = createAccountSpecificGrants(path)
    expect(store.forgetOrigin(SITE)).toBe(1)
    await store.flush()
    expect(restart(path).map((each) => each.origin)).toEqual([OTHER])
    expect(readFileSync(path, 'utf8')).not.toContain('second')
    expect(readFileSync(path, 'utf8')).toContain('"dup"')
  })

  it('is taken back with the integration it belongs to and with a declaration that changed', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), DUPLICATE, recordText(OTHER_GRANT), recordText({ ...OTHER_GRANT, account: { ...OTHER_GRANT.account, accountId: 'dup' } })])
    const store = createAccountSpecificGrants(path)
    store.dropPrincipal(TOKEN)
    expect(store.get(OTHER_GRANT.principal, OTHER, 'd'.repeat(64))).toBeUndefined()
    await store.flush()
    expect(restart(path)).toEqual([])
  })

  it('is replaced by a grant given anew, which is then the only record of its principal and site', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), DUPLICATE])
    const store = createAccountSpecificGrants(path)
    expect(store.grant(grant({ account: { entryId: 'builtin:orivon-mnemonic', accountId: 'third', label: 'Third account' } }))).toBe(true)
    await store.flush()
    const saved = (JSON.parse(readFileSync(path, 'utf8')) as { grants: Array<{ account: { accountId: string } }> }).grants
    expect(saved.map((each) => each.account.accountId)).toEqual(['third'])
  })

  it('leaves a record that cannot be read in the file after a Delete, and says how many in the log, naming nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(quiet)
    const path = fileIn()
    writeGrants(path, [recordText(grant()), UNREAD, NOT_AN_OBJECT])
    const store = createAccountSpecificGrants(path)
    store.all()
    warn.mockClear()
    store.forgetOrigin(SITE)
    await store.flush()
    expect(readFileSync(path, 'utf8')).toContain(UNREAD)
    const lines = warn.mock.calls.map((call) => String(call[0]))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/\b1\b.*stay/)
    expect(lines[0]).not.toMatch(/token-site|future|big/)
  })
})
