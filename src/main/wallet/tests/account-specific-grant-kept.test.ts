import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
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

  it('goes when the grant it names is taken back by the person: a switch off, a Delete of the site and Clear data each take it from the file', async () => {
    silence()
    const path = fileIn()
    const text = (): string => readFileSync(path, 'utf8')
    const cases: Array<[string, (store: ReturnType<typeof createAccountSpecificGrants>) => void]> = [
      ['a switch off', (store) => { expect(store.revoke(FUTURE, SITE)).toBe(true) }],
      ['the Delete of its site', (store) => { store.forgetOrigin(SITE) }],
      ['Clear data', (store) => { store.forgetAll() }]
    ]
    for (const [, take] of cases) {
      writeGrants(path, [UNREAD, NOT_AN_OBJECT])
      const store = createAccountSpecificGrants(path)
      take(store)
      await store.flush()
      expect(text()).not.toContain(FUTURE)
      expect(text()).toContain(NOT_AN_OBJECT)
      expect(createAccountSpecificGrants(path).all()).toEqual([])
    }
  })

  it('stays when an integration is added to the browser and the site\'s own copy ends: the sweep drops the grants it can read and spares the records it cannot', async () => {
    silence()
    const path = fileIn()
    const ELSEWHERE = `{ "principal": "${TOKEN}", "origin": "https://third.example", "scope": "all" }`
    writeGrants(path, [recordText(grant()), UNREAD, ELSEWHERE, recordText({ ...grant(), origin: OTHER })])
    const store = createAccountSpecificGrants(path)
    store.dropPrincipal(TOKEN)
    await store.flush()
    expect(store.all()).toEqual([])
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(UNREAD)
    expect(text).toContain(ELSEWHERE)
    expect(createAccountSpecificGrants(path).all()).toEqual([])
    store.dropPrincipal(FUTURE)
    await store.flush()
    expect(readFileSync(path, 'utf8')).toContain(UNREAD)
    expect(store.revoke(FUTURE, SITE)).toBe(true)
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain(FUTURE)
  })

  it('goes with the integration the person set aside the record that held it of: forgetPrincipal takes the grants and the records that name it, at any site, and no other', async () => {
    silence()
    const path = fileIn()
    const AT_OTHER = `{ "principal": "${FUTURE}", "origin": "${OTHER}", "scope": "all" }`
    const NAMES_NO_SITE = `{ "principal": "${FUTURE}", "kdf": "v2" }`
    const NAMES_OTHER_INTEGRATION = `{ "principal": "integration:${SITE}#other", "origin": "${SITE}", "scope": "all" }`
    writeGrants(path, [recordText(grant()), recordText(grant({ principal: FUTURE })), UNREAD, AT_OTHER, NAMES_NO_SITE, NAMES_OTHER_INTEGRATION, NOT_AN_OBJECT])
    const store = createAccountSpecificGrants(path)
    store.forgetPrincipal(FUTURE)
    await store.flush()
    expect(store.all().map((each) => each.principal)).toEqual([TOKEN])
    const text = readFileSync(path, 'utf8')
    for (const gone of [UNREAD, AT_OTHER]) expect(text).not.toContain(gone)
    expect(text).not.toContain(`"principal":"${FUTURE}"`)
    for (const stays of [NAMES_OTHER_INTEGRATION, NOT_AN_OBJECT, NAMES_NO_SITE]) expect(text).toContain(stays)
    expect(createAccountSpecificGrants(path).all().map((each) => each.principal)).toEqual([TOKEN])
  })

  it('stays when what is taken back is another site or another integration, and when it names no site or no integration', async () => {
    silence()
    const path = fileIn()
    const NAMES_NO_SITE = '{ "principal": "integration:https://elsewhere.example#t", "kdf": "v2" }'
    const ELSEWHERE = `{ "principal": "integration:${OTHER}#future", "origin": "${OTHER}", "scope": "all" }`
    writeGrants(path, [recordText(grant()), UNREAD, NOT_AN_OBJECT, NAMES_NO_SITE, ELSEWHERE])
    const store = createAccountSpecificGrants(path)
    expect(store.revoke(TOKEN, SITE)).toBe(true)
    store.dropPrincipal(`integration:${SITE}#other`)
    store.forgetOrigin('https://third.example')
    await store.flush()
    for (const record of [UNREAD, NOT_AN_OBJECT, NAMES_NO_SITE, ELSEWHERE]) expect(readFileSync(path, 'utf8')).toContain(record)
    store.forgetOrigin(OTHER)
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain(ELSEWHERE)
    for (const record of [UNREAD, NOT_AN_OBJECT, NAMES_NO_SITE]) expect(readFileSync(path, 'utf8')).toContain(record)
  })

  it('is replaced by a grant the person gives for its principal and site, remembered or for this time, and neither is refused', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [UNREAD, NOT_AN_OBJECT])
    const store = createAccountSpecificGrants(path)
    expect(store.grant(grant({ principal: FUTURE }))).toBe(true)
    expect(store.get(FUTURE, SITE, HASH)?.duration).toBe('remembered')
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain('"scope"')
    expect(readFileSync(path, 'utf8')).toContain(NOT_AN_OBJECT)
    expect(createAccountSpecificGrants(path).get(FUTURE, SITE, HASH)?.principal).toBe(FUTURE)

    writeGrants(path, [UNREAD, NOT_AN_OBJECT])
    const visit = createAccountSpecificGrants(path)
    expect(visit.grant(grant({ principal: FUTURE, duration: 'this-time' }))).toBe(true)
    expect(visit.get(FUTURE, SITE, HASH)?.duration).toBe('this-time')
    await visit.flush()
    expect(readFileSync(path, 'utf8')).not.toContain(FUTURE)
    expect(createAccountSpecificGrants(path).all()).toEqual([])
  })

  it('goes when a grant of its principal and site is dropped for a declaration that changed', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant({ principal: FUTURE })), UNREAD])
    const store = createAccountSpecificGrants(path)
    expect(store.get(FUTURE, SITE, 'd'.repeat(64))).toBeUndefined()
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain(FUTURE)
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
  const notes: Array<{ area: string, code?: string, summary: string, detail?: string }> = []
  afterEach(() => { setProblemNoter(() => undefined); notes.length = 0 })
  const watchNotes = (): void => { setProblemNoter((problem) => { notes.push(problem); return 'id' }) }
  const seed = (text: string): string => {
    const path = fileIn()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }

  it('that is not JSON is copied beside itself and the grants start empty; the copy read back, a grant given writes the file anew and the copy keeps the old bytes', async () => {
    silence()
    watchNotes()
    const path = seed('{ not json')
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toEqual([])
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe('{ not json')
    expect(store.grant(grant())).toBe(true)
    await store.flush()
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe('{ not json')
    expect(createAccountSpecificGrants(path).all()).toHaveLength(1)
    expect(notes).toEqual([expect.objectContaining({ area: 'wallet', code: 'set-aside', detail: 'account-specific.json' })])
  })

  it.each([
    ['is another version', JSON.stringify({ version: 9, grants: [grant()] })],
    ['holds no list of grants', JSON.stringify({ version: 1, grants: {} })],
    ['is not an object', '[1]']
  ])('that %s is copied beside itself and left as it is: no grant is read, a grant given holds for this run only, and the file is the bytes it was after every save and a restart', async (_name, text) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(quiet)
    vi.spyOn(console, 'error').mockImplementation(quiet)
    watchNotes()
    const path = seed(text)
    const store = createAccountSpecificGrants(path)
    expect(store.all()).toEqual([])
    expect(store.grant(grant())).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)).toBeDefined()
    expect(store.revoke(OTHER_GRANT.principal, OTHER)).toBe(false)
    await store.flush()
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
    expect(readdirSync(dirname(path)).sort()).toEqual(['account-specific.json', 'account-specific.json.corrupt'])
    expect(warn.mock.calls.map((call) => String(call[0])).join('\n')).toContain('nothing is written over it')
    expect(notes).toEqual([expect.objectContaining({ area: 'wallet', code: 'blocked', detail: 'account-specific.json' })])
    expect(notes[0]?.summary).toContain('version or a form this build does not read')
    expect(notes[0]?.summary).toContain('left as it is')
    const again = createAccountSpecificGrants(path)
    expect(again.all()).toEqual([])
    again.grant(grant())
    await again.flush()
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('that was left as it is is read and written again once the person has mended it', async () => {
    silence()
    const path = seed(JSON.stringify({ version: 9, grants: [] }))
    expect(createAccountSpecificGrants(path).all()).toEqual([])
    writeGrants(path, [recordText(grant())])
    const store = createAccountSpecificGrants(path)
    expect(store.all().map((each) => each.principal)).toEqual([TOKEN])
    store.grant(OTHER_GRANT)
    await store.flush()
    expect(createAccountSpecificGrants(path).all()).toHaveLength(2)
  })

  it('that could not be copied stays left as it is for the run, also once it is mended: a store opened later does not write it', async () => {
    silence()
    const path = seed(JSON.stringify({ version: 9, grants: [] }))
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    expect(createAccountSpecificGrants(path).all()).toEqual([])
    const mended = JSON.stringify({ version: 1, grants: [] })
    writeFileSync(path, mended)
    const store = createAccountSpecificGrants(path)
    store.grant(grant())
    await store.flush()
    expect(readFileSync(path, 'utf8')).toBe(mended)
  })

  it('is not written over when no copy can be made: a grant holds for this run, and the file is as it was', async () => {
    silence()
    const path = fileIn()
    for (let n = 0; n < 64; n += 1) mkdirSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, { recursive: true })
    writeFileSync(path, '{ not json')
    const store = createAccountSpecificGrants(path)
    expect(store.grant(grant())).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)).toBeDefined()
    await store.flush()
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
    expect(readdirSync(dirname(path))).toHaveLength(65)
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
    writeGrants(path, [...manyOf(MAX_ACCOUNT_SPECIFIC_GRANTS + 3), NOT_AN_OBJECT])
    const store = createAccountSpecificGrants(path)
    expect(store.forgetAll()).toBe(MAX_ACCOUNT_SPECIFIC_GRANTS)
    await store.flush()
    expect(restart(path)).toEqual([])
    expect(readFileSync(path, 'utf8')).toContain(NOT_AN_OBJECT)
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

  it('is the one that wins when a grant is written twice: the newest, as the limit keeps', async () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant()), DUPLICATE])
    const store = createAccountSpecificGrants(path)
    expect(store.get(TOKEN, SITE, HASH)?.account.accountId).toBe('second')
    expect(store.revoke(TOKEN, SITE)).toBe(true)
    await store.flush()
    expect(restart(path)).toEqual([])
  })
})

describe('what a report is told of the Account (specific) grants file', () => {
  it('is how many records are kept, with fixed words and no record, principal or key', () => {
    silence()
    const path = fileIn()
    writeGrants(path, [UNREAD, NOT_AN_OBJECT, recordText(grant())])
    const notes: Array<{ summary: string, code: string, detail: string }> = []
    createAccountSpecificGrants(path, { noteProblem: (problem) => { notes.push(problem) } }).all()
    expect(notes).toHaveLength(1)
    expect(notes[0]?.code).toBe('account-specific-kept')
    expect(notes[0]?.detail).toContain('2')
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toMatch(/token-site|future|big/)
  })

  it('is nothing when the file kept nothing', () => {
    silence()
    const path = fileIn()
    writeGrants(path, [recordText(grant())])
    const notes: unknown[] = []
    createAccountSpecificGrants(path, { noteProblem: (problem) => { notes.push(problem) } }).all()
    expect(notes).toEqual([])
  })

  it('is that the file can be neither read nor copied, said once by the reading of the file and not again by the store, when a grant is given for this run only', async () => {
    silence()
    const path = fileIn()
    for (let n = 0; n < 64; n += 1) mkdirSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, { recursive: true })
    writeFileSync(path, '{ not json')
    const own: Array<{ code: string }> = []
    const reported: Array<{ code?: string, detail?: string }> = []
    setProblemNoter((problem) => { reported.push(problem); return 'id' })
    try {
      const store = createAccountSpecificGrants(path, { noteProblem: (problem) => { own.push(problem) } })
      expect(store.grant(grant())).toBe(true)
      await store.flush()
    } finally {
      setProblemNoter(() => undefined)
    }
    expect(own).toEqual([])
    expect(reported.map((note) => note.code)).toEqual(['blocked'])
    expect(reported[0]?.detail).toContain('account-specific')
  })
})
