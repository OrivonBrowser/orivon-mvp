import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ForgetOwed } from '../../integrations/choices-owed.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import type { AccountSpecificGrant, AccountSpecificGrantsOptions } from '../account-specific-grant.js'
import { SUMMARY_CHARS } from '../../diagnostics/problem-notes.js'
import { ACCOUNT_SPECIFIC_OWED_DROPPED_NOTE, ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, ACCOUNT_SPECIFIC_OWED_FILE, ACCOUNT_SPECIFIC_OWED_NOTE, ACCOUNT_SPECIFIC_OWED_UNPAID_NOTE, entryOf, forgetOf } from '../account-specific-owed.js'

// A Delete, Clear data, switch or removal that meets an Account (specific) grants file this build cannot use is written down beside it and made at the first start that can.
const SITE = 'https://token-site.eth'
const OTHER = 'https://other-site.eth'
const TOKEN = `integration:${SITE}#token`
const FEED = `integration:${SITE}#feed`
const ELSEWHERE = `integration:${OTHER}#token`
const HASH = 'a'.repeat(64)
const NEWER = JSON.stringify({ version: 9, grants: [] })

const grant = (extra: Partial<AccountSpecificGrant> = {}): AccountSpecificGrant =>
  ({ principal: TOKEN, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin:orivon-mnemonic', accountId: 'main', label: 'Main account' }, duration: 'remembered', givenUnder: 'checked', ...extra })
const textOf = (value: AccountSpecificGrant): string => JSON.stringify((({ duration: _duration, ...rest }) => rest)(value))

const noted: Array<{ area: string, code?: string, summary: string, detail?: string }> = []
const problems: Array<{ code: string, summary: string, detail: string }> = []
setProblemNoter((problem) => { noted.push(problem); return 'id' })
afterEach(() => { vi.restoreAllMocks(); noted.length = 0; problems.length = 0 })

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const seed = (text: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-acct-owed-'))
  folders.push(dir)
  const path = join(dir, 'integrations', 'account-specific.json')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const owedPath = (path: string): string => join(dirname(path), ACCOUNT_SPECIFIC_OWED_FILE)
const owedEntries = (path: string): string[] => existsSync(owedPath(path)) ? (JSON.parse(readFileSync(owedPath(path), 'utf8')) as { origins: string[] }).origins : []
/** The readable file the person puts back, holding `grants` as written. */
const readable = (path: string, grants: readonly AccountSpecificGrant[]): void => { writeFileSync(path, `{"version":1,"grants":[${grants.map(textOf).join(',')}]}`) }
const principalsOnDisk = (path: string): string[] => (JSON.parse(readFileSync(path, 'utf8')) as { grants: Array<{ principal: string }> }).grants.map((each) => each.principal)
const quiet = (): void => {}

/** A clock the test moves. */
function clock (at: number): { readonly now: () => number, readonly set: (to: number) => void } {
  let time = at
  return { now: () => time, set: (to) => { time = to } }
}
/** A start of the store over `path`. */
function start (path: string, time: ReturnType<typeof clock>, extra: Partial<AccountSpecificGrantsOptions> = {}): ReturnType<typeof createAccountSpecificGrants> {
  vi.spyOn(console, 'warn').mockImplementation(quiet)
  vi.spyOn(console, 'error').mockImplementation(quiet)
  return createAccountSpecificGrants(path, { now: time.now, noteProblem: (problem) => { problems.push(problem) }, ...extra })
}
/** A write of `file` that fails until the returned function is called: its temporary file is a folder. */
function refuseWrites (file: string): () => void {
  const stuck = `${file}.${String(process.pid)}.tmp`
  mkdirSync(stuck)
  return () => { rmSync(stuck, { recursive: true }) }
}

describe('what the owed list tells a report', () => {
  it('keeps every summary within what a report shows, so no clause is cut', () => {
    for (const note of [ACCOUNT_SPECIFIC_OWED_NOTE, ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, ACCOUNT_SPECIFIC_OWED_DROPPED_NOTE, ACCOUNT_SPECIFIC_OWED_UNPAID_NOTE]) expect(note.length).toBeLessThanOrEqual(SUMMARY_CHARS)
  })

  it('says in the detail of the written-down note that an older version of Orivon still finds the grants', () => {
    const store = start(seed(NEWER), clock(1000))
    expect(() => { store.forgetOrigin(SITE) }).toThrow(ForgetOwed)
    expect(problems).toEqual([expect.objectContaining({ code: 'account-specific-owed', detail: expect.stringContaining('still finds them') })])
    expect(problems[0]?.detail).toContain(ACCOUNT_SPECIFIC_OWED_FILE)
  })
})

describe('a forget of Account (specific) grants while the file cannot be used', () => {
  it('is written down by a Delete, which throws as written down and leaves the file as it is', () => {
    const path = seed(NEWER)
    const time = clock(1000)
    const store = start(path, time)

    expect(() => { store.forgetOrigin(SITE) }).toThrow(ForgetOwed)

    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
    expect(problems.map((problem) => problem.code)).toEqual(['account-specific-owed'])
    expect(JSON.stringify(problems)).not.toMatch(/token-site/)
  })

  it('is written down by Clear data of every site, which throws as written down', () => {
    const path = seed(NEWER)
    const store = start(path, clock(1000))

    expect(() => { store.forgetAll() }).toThrow(ForgetOwed)

    expect(owedEntries(path)).toEqual(['every-site @1000'])
  })

  it('is written down by the switch of one grant and by the removal of the record that held an integration, which throw nothing', () => {
    const path = seed(NEWER)
    const time = clock(1000)
    const store = start(path, time)
    expect(store.grant(grant())).toBe(true)

    expect(store.revoke(TOKEN, SITE)).toBe(true)
    time.set(1100)
    expect(() => { store.forgetPrincipal(FEED) }).not.toThrow()

    expect(owedEntries(path)).toEqual([`grant @1000 ${TOKEN} ${SITE}`, `principal @1100 ${FEED}`])
    expect(store.all()).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
  })

  it('still forgets the grants the run holds, which a Delete takes whether the file is read or not', () => {
    const path = seed(NEWER)
    const store = start(path, clock(1000))
    store.grant(grant())
    store.grant(grant({ principal: ELSEWHERE, origin: OTHER }))

    expect(() => { store.forgetOrigin(SITE) }).toThrow(ForgetOwed)

    expect(store.all().map((each) => each.principal)).toEqual([ELSEWHERE])
  })

  it('is told as a failure, not as written down, when it could not be written down either', () => {
    const path = seed(NEWER)
    mkdirSync(owedPath(path))
    const store = start(path, clock(1000))

    const thrown = (() => { try { store.forgetOrigin(SITE) } catch (error) { return error } })()

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).not.toBeInstanceOf(ForgetOwed)
    expect((thrown as Error).message).toContain('could not be written down either')
  })

  it('is written down once, with the newest time, however many times it is asked for', () => {
    const path = seed(NEWER)
    const time = clock(1000)
    const store = start(path, time)
    expect(() => { store.forgetOrigin(SITE) }).toThrow(ForgetOwed)
    time.set(2000)
    expect(() => { store.forgetOrigin(SITE) }).toThrow(ForgetOwed)

    expect(owedEntries(path)).toEqual([`site @2000 ${SITE}`])
  })

  it('is no debt of a file that is read, of a private session, or of a forget that has nothing to take', () => {
    const path = seed('{"version":1,"grants":[]}')
    const store = start(path, clock(1000))
    expect(() => { store.forgetOrigin(SITE); store.forgetAll(); store.forgetPrincipal(TOKEN); store.revoke(TOKEN, SITE) }).not.toThrow()
    expect(existsSync(owedPath(path))).toBe(false)

    const priv = createAccountSpecificGrants(null)
    expect(() => { priv.forgetOrigin(SITE); priv.forgetAll() }).not.toThrow()
  })
})

describe('what is written down is made at the first start that can use the file', () => {
  it('takes the grants of the deleted site, the unreadable records that name it and no other site, and writes the file at once', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    const unread = `{ "principal": "${FEED}",  "origin": "${SITE}", "declarationHash": "${HASH}", "account": { "id": 7.0 }, "scope": "all" }`
    writeFileSync(path, `{"version":1,"grants":[${textOf(grant({ givenAt: 500 }))},${unread},${textOf(grant({ principal: ELSEWHERE, origin: OTHER, givenAt: 500 }))}]}`)

    const next = start(path, clock(5000))

    expect(next.all().map((each) => each.principal)).toEqual([ELSEWHERE])
    expect(principalsOnDisk(path)).toEqual([ELSEWHERE])
    expect(readFileSync(path, 'utf8')).not.toContain('feed')
    expect(owedEntries(path)).toEqual([])
  })

  it('takes every grant for Clear data, the one grant for a switch, and a principal at every site for a removal', () => {
    const path = seed(NEWER)
    const first = start(path, clock(1000))
    expect(() => { first.forgetAll() }).toThrow(ForgetOwed)
    readable(path, [grant({ givenAt: 500 }), grant({ principal: ELSEWHERE, origin: OTHER, givenAt: 500 })])
    expect(start(path, clock(5000)).all()).toEqual([])
    expect(principalsOnDisk(path)).toEqual([])

    writeFileSync(path, NEWER)
    const second = start(path, clock(1000))
    second.grant(grant())
    second.revoke(TOKEN, SITE)
    readable(path, [grant({ givenAt: 500 }), grant({ principal: FEED, givenAt: 500 })])
    expect(start(path, clock(5000)).all().map((each) => each.principal)).toEqual([FEED])

    writeFileSync(path, NEWER)
    const third = start(path, clock(1000))
    third.forgetPrincipal(FEED)
    readable(path, [grant({ principal: FEED, givenAt: 500 }), grant({ principal: FEED, origin: SITE, givenAt: 500 }), grant({ givenAt: 500 })])
    expect(start(path, clock(5000)).all().map((each) => each.principal)).toEqual([TOKEN])
  })

  it('takes the grants given at or before it, those that say no time included, and none given after it', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    const at = (name: string, givenAt?: number): AccountSpecificGrant => grant({ principal: `integration:${SITE}#${name}`, ...(givenAt === undefined ? {} : { givenAt }) })
    readable(path, [at('before', 999), at('exactly', 1000), at('after', 1001), at('none')])

    const next = start(path, clock(5000))

    expect(next.all().map((each) => each.principal)).toEqual([`integration:${SITE}#after`])
    expect(principalsOnDisk(path)).toEqual([`integration:${SITE}#after`])
  })

  it('is made again by the next start when the list could not be told so, and takes nothing given since', async () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    readable(path, [grant({ givenAt: 500 })])
    const mend = refuseWrites(owedPath(path))

    const second = start(path, clock(3000))
    expect(second.all()).toEqual([])
    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(noted.map((each) => each.code)).toContain('owed-unpaid')
    second.grant(grant({ account: { entryId: 'builtin:orivon-mnemonic', accountId: 'second', label: 'Second account' } }))
    await second.flush()
    mend()

    const third = start(path, clock(4000))

    expect(third.all().map((each) => each.account.accountId)).toEqual(['second'])
    expect(principalsOnDisk(path)).toEqual([TOKEN])
    expect(owedEntries(path)).toEqual([])
  })

  it('spares the principals the registry holds for a record it cannot read, judged when the forget is made', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    readable(path, [grant({ givenAt: 500 }), grant({ principal: FEED, givenAt: 500 })])

    const next = start(path, clock(5000), { keeps: (principal) => principal === FEED })

    expect(next.all().map((each) => each.principal)).toEqual([FEED])
    expect(principalsOnDisk(path)).toEqual([FEED])
  })

  it('takes a switch-off and a removal whatever a record it cannot read holds at the start that makes them, and spares only the principals a Delete or Clear data names', () => {
    const path = seed(NEWER)
    const first = start(path, clock(1000))
    first.grant(grant())
    first.revoke(TOKEN, SITE)
    first.forgetPrincipal(FEED)
    readable(path, [grant({ givenAt: 500 }), grant({ principal: FEED, givenAt: 500 })])

    const next = start(path, clock(5000), { keeps: () => true })

    expect(next.all()).toEqual([])
    expect(principalsOnDisk(path)).toEqual([])
    expect(owedEntries(path)).toEqual([])
  })

  it('stays written down while the file is still one it cannot use, and takes nothing of what the person did in that run', async () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)

    const again = start(path, clock(2000))
    again.grant(grant())
    await again.flush()

    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
  })

  it('is told to a report in fixed words when the file could not be written, and stays', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    readable(path, [grant({ givenAt: 500 })])
    refuseWrites(path)

    start(path, clock(3000)).all()

    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(noted.map((each) => each.code)).toContain('owed-unpaid')
    expect(JSON.stringify(noted)).not.toMatch(/token-site/)
    expect(principalsOnDisk(path)).toEqual([TOKEN])
  })
})

describe('what is written down is dropped only when the file it was to take out of is started over', () => {
  it('stays written down at a start that finds no file, so a readable file put back later still has the forget made', async () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    rmSync(path)

    const empty = start(path, clock(2000))
    expect(empty.all()).toEqual([])
    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(problems.map((problem) => problem.code)).not.toContain('account-specific-owed-dropped')

    readable(path, [grant({ givenAt: 500 }), grant({ principal: FEED, givenAt: 1500 })])
    const back = start(path, clock(3000))

    expect(back.all().map((each) => each.principal)).toEqual([FEED])
    expect(principalsOnDisk(path)).toEqual([FEED])
    expect(owedEntries(path)).toEqual([])
  })

  it('has no file to forget from at a start, so a grant given since stays once the file is read', async () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    rmSync(path)

    const empty = start(path, clock(2000))
    expect(empty.all()).toEqual([])
    empty.grant(grant())
    await empty.flush()

    expect(start(path, clock(3000)).all().map((each) => each.principal)).toEqual([TOKEN])
    expect(owedEntries(path)).toEqual([])
  })

  it('starts over bytes that are not JSON once their copy is kept, so a grant given since stays', async () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    writeFileSync(path, '{ not json')

    const fresh = start(path, clock(2000))
    expect(fresh.all()).toEqual([])
    expect(owedEntries(path)).toEqual([])
    expect(problems.map((problem) => problem.code)).toContain('account-specific-owed-dropped')
    fresh.grant(grant())
    await fresh.flush()

    expect(start(path, clock(3000)).all().map((each) => each.principal)).toEqual([TOKEN])
    const copies = readdirSync(dirname(path)).filter((name) => name.startsWith('account-specific.json.corrupt')).map((name) => readFileSync(join(dirname(path), name), 'utf8'))
    expect(copies).toContain('{ not json')
  })

  it('stays on the list when it could not be taken off, and says so', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    writeFileSync(path, '{ not json')
    refuseWrites(owedPath(path))

    start(path, clock(2000)).all()

    expect(owedEntries(path)).toEqual([`site @1000 ${SITE}`])
    expect(problems.map((problem) => problem.code)).toContain('account-specific-owed-unpaid')
  })

  it('is told as some it cannot count, when the list cannot be read at the start that starts the file over', () => {
    const path = seed(NEWER)
    expect(() => { start(path, clock(1000)).forgetOrigin(SITE) }).toThrow(ForgetOwed)
    writeFileSync(owedPath(path), '{"version":2,"origins":[]}')
    writeFileSync(path, '{ not json')

    start(path, clock(2000)).all()

    expect(problems.find((problem) => problem.code === 'account-specific-owed-unpaid')?.detail).toContain('an unknown number')
    expect(problems.map((problem) => problem.code)).not.toContain('account-specific-owed-dropped')
  })
})

describe('the time a grant was given at', () => {
  it('is written with a remembered grant and read back, and is the time the grant was given or the one it already had', async () => {
    const path = seed('{"version":1,"grants":[]}')
    const time = clock(1000)
    const store = start(path, time)
    store.grant(grant())
    time.set(2000)
    store.grant(grant({ principal: FEED, givenAt: 5 }))
    await store.flush()

    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ grants: [{ principal: TOKEN, givenAt: 1000 }, { principal: FEED, givenAt: 5 }] })
    expect(start(path, time).all().map((each) => each.givenAt)).toEqual([1000, 5])
  })

  it('is none for a record that says none, which is older than any forget and still a grant', () => {
    const path = seed('{"version":1,"grants":[]}')
    writeFileSync(path, `{"version":1,"grants":[${textOf(grant())}]}`)

    expect(start(path, clock(1000)).all().map((each) => [each.principal, each.givenAt])).toEqual([[TOKEN, undefined]])
  })

  it('keeps a record unread when it says a time that is not a safe integer, and a save does not erase it', async () => {
    for (const bad of ['"soon"', '-5', '1.5', 'null', '9007199254740993']) {
      const path = seed('{"version":1,"grants":[]}')
      const odd = textOf(grant({ principal: FEED })).replace(/}$/, `,"givenAt":${bad}}`)
      writeFileSync(path, `{"version":1,"grants":[${textOf(grant())},${odd}]}`)

      const store = start(path, clock(1000))
      expect(store.all().map((each) => each.principal)).toEqual([TOKEN])
      store.grant(grant({ principal: ELSEWHERE, origin: OTHER }))
      await store.flush()

      expect(readFileSync(path, 'utf8')).toContain(`"givenAt":${bad}`)
      expect(start(path, clock(2000)).all().map((each) => each.principal)).toEqual([TOKEN, ELSEWHERE])
    }
  })
})

describe('the entry of a forget', () => {
  it('is read back as it was written, with its time', () => {
    for (const owed of [{ kind: 'site', origin: SITE, at: 7 }, { kind: 'every-site', at: 8 }, { kind: 'principal', principal: TOKEN, at: 9 }, { kind: 'grant', principal: TOKEN, origin: SITE, at: 10 }] as const) {
      const entry = entryOf(owed)
      expect(entry).toBeDefined()
      expect(forgetOf(entry ?? '')).toEqual(owed)
    }
  })

  it('is none for a forget with a space in a part, and for words this version did not write, an entry with no time included', () => {
    expect(entryOf({ kind: 'site', origin: 'https://a b.example', at: 1 })).toBeUndefined()
    expect(entryOf({ kind: 'site', origin: '', at: 1 })).toBeUndefined()
    for (const entry of [`site ${SITE}`, 'site @7', `site @7 ${SITE} extra`, 'every-site @7 more', `grant @7 ${TOKEN}`, `unknown @7 ${SITE}`, `site @7  ${SITE}`, '']) expect(forgetOf(entry)).toBeUndefined()
  })
})
