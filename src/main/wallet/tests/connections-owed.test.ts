import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { allocateGroup, setSiteChoice } from '../../../wallet/address-groups.js'
import type { TriageEdit } from '../../../wallet/address-groups.js'
import { SUMMARY_CHARS } from '../../diagnostics/problem-notes.js'
import { CONNECTIONS_FILE, ConnectionsNotRead, ConnectionsOwed, createConnections } from '../connections.js'
import type { ConnectionsProblem } from '../connections.js'
import { CONNECTIONS_OWED_FILE, entryOf, forgetOf } from '../connections-owed.js'
import { CONNECTIONS_OWED_DROPPED_WORDS, CONNECTIONS_OWED_UNPAID_WORDS, CONNECTIONS_OWED_WORDS } from '../connections-words.js'
import { createTriageStore } from '../triage-store.js'

// A Delete or Clear data that meets a connections file this build cannot read is written down beside it and made at the first start that reads it.
const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const SCORES = 'integration:https://shop.example#scores'
const FEED = 'integration:https://shop.example#feed'
const ETH = 'ETH_0_1'
const MADE = 'written down Delete or Clear data of wallet connections made'
const canRefuseAccess = process.platform !== 'win32' && process.getuid?.() !== 0

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'connections-owed-')); dirs.push(dir); return dir }

const record = (principal: string, rest: Record<string, unknown> = {}): Record<string, unknown> => ({ principal, code: ETH, connectedAt: 1, how: 'asked', switchedOff: [], ...rest })
/** The file of a version this build does not read, and the file it reads in its place once the person has put the records back. */
const unreadable = (dir: string): void => { writeFileSync(join(dir, CONNECTIONS_FILE), '{"version":2,"records":[]}') }
const readable = (dir: string, records: readonly unknown[]): void => { writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records })) }
const fileRecords = (dir: string): string[] => (JSON.parse(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')) as { records: Array<{ principal: string }> }).records.map((each) => each.principal)
const owedFile = (dir: string): string[] => existsSync(join(dir, CONNECTIONS_OWED_FILE)) ? (JSON.parse(readFileSync(join(dir, CONNECTIONS_OWED_FILE), 'utf8')) as { origins: string[] }).origins : []

function ownGroup (triage: ReturnType<typeof createTriageStore>, principal: string, id: string): void {
  const edit = triage.edit((state): TriageEdit => {
    const group = allocateGroup(state, { id, label: `Separate for ${principal}`.slice(0, 60), codes: [ETH] })
    return group.ok ? setSiteChoice(group.state, { principal, code: ETH, groupId: id }) : group
  })
  expect(edit.ok).toBe(true)
}
const choiceHolders = (triage: ReturnType<typeof createTriageStore>): string[] => triage.state().choices.map((choice) => choice.principal).sort()

/** A start of the store over `dir`: what it logged and noted is read from the result. */
function start (dir: string, triage = createTriageStore({ log: () => {} }), extra: { maxFileBytes?: number, now?: () => number } = {}) {
  const logged: string[] = []
  const problems: ConnectionsProblem[] = []
  const connections = createConnections({ dir, triage, now: () => 1_000, log: (message) => { logged.push(message) }, noteProblem: (problem) => { problems.push(problem) }, ...extra })
  return { connections, logged, problems, triage }
}
const codes = (problems: readonly ConnectionsProblem[]): string[] => problems.map((problem) => problem.code)
/** A write of `file` in `dir` that fails until the returned function is called: its temporary file is a folder. */
function refuseWrites (dir: string, file: string): () => void {
  const stuck = join(dir, `${file}.${String(process.pid)}.tmp`)
  mkdirSync(stuck)
  return () => { rmSync(stuck, { recursive: true }) }
}
/** A clock the test moves. */
function clock (at: number): { readonly now: () => number, readonly set: (to: number) => void } {
  let time = at
  return { now: () => time, set: (to) => { time = to } }
}

describe('a Delete that meets a connections file this build cannot read', () => {
  it('forgets the site at the first start that reads the file', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, OTHER, 'site-2')
    unreadable(dir)
    const first = createConnections({ dir, triage, now: () => 1_000, log: () => {} })
    expect(() => { first.forget(SITE) }).toThrow()

    readable(dir, [record(SITE, { switchedOff: ['sign'] }), record(OTHER)])
    const second = createConnections({ dir, triage, now: () => 1_000, log: () => {} })

    expect(second.get(SITE, ETH)).toBeUndefined()
    expect(second.get(OTHER, ETH)).toBeDefined()
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([OTHER])
  })

  it('is written down, the address choices and what the run holds are forgotten now, and the file is left as it is', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, OTHER, 'site-2')
    unreadable(dir)
    const blocked = start(dir, triage).connections
    blocked.connected(SITE, [ETH], 'asked')
    blocked.connected(OTHER, [ETH], 'asked')

    expect(() => { blocked.forget(SITE) }).toThrow(ConnectionsOwed)

    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])
    expect(choiceHolders(triage)).toEqual([OTHER])
    expect(blocked.get(SITE, ETH)).toBeUndefined()
    expect(blocked.get(OTHER, ETH)).toBeDefined()
    expect(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')).toBe('{"version":2,"records":[]}')
  })

  it('is a ConnectionsNotRead as well, so a caller that knows only the older error still reports it', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsNotRead)
  })

  it('keeps an integration of the site that stays installed, with its address choice, and forgets the others', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, SCORES, 'site-2')
    ownGroup(triage, FEED, 'site-3')
    unreadable(dir)
    expect(() => { start(dir, triage).connections.forget(SITE, [SCORES]) }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example #scores'])
    expect(choiceHolders(triage)).toEqual([SCORES])

    readable(dir, [record(SITE), record(SCORES), record(FEED), record(OTHER)])
    const second = start(dir, triage)

    expect(fileRecords(dir).sort()).toEqual([OTHER, SCORES])
    expect(second.connections.get(SCORES, ETH)).toBeDefined()
    expect(second.connections.get(FEED, ETH)).toBeUndefined()
    expect(choiceHolders(triage)).toEqual([SCORES])
  })

  it('forgets the connections of an integration that was removed, and no other', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SCORES, 'site-1')
    ownGroup(triage, SITE, 'site-2')
    unreadable(dir)
    expect(() => { start(dir, triage).connections.forgetPrincipals([SCORES]) }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)).toEqual(['principals @1000 https://shop.example #scores'])
    expect(choiceHolders(triage)).toEqual([SITE])

    readable(dir, [record(SITE), record(SCORES), record(FEED)])
    start(dir, triage)

    expect(fileRecords(dir).sort()).toEqual([SITE, FEED])
  })

  it('is the same for Clear data of every site: the integrations stay', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, SCORES, 'site-2')
    unreadable(dir)
    expect(() => { start(dir, triage).connections.forgetAllSites() }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)).toEqual(['every-site @1000'])
    expect(choiceHolders(triage)).toEqual([SCORES])

    readable(dir, [record(SITE), record(OTHER), record(SCORES)])
    start(dir, triage)

    expect(fileRecords(dir)).toEqual([SCORES])
  })

  it('takes out the items of the file it cannot read that name the site, and leaves the others', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    const future = (principal: string) => record(principal, { how: 'trusted' })
    readable(dir, [future(SITE), future(OTHER), record(SITE, { code: 'BTC_0_1' })])

    start(dir)

    expect(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')).toContain(OTHER)
    expect(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')).not.toContain(SITE)
  })

  it('leaves the list empty once it is made, and makes nothing a second time', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE)])
    const second = start(dir)
    expect(owedFile(dir)).toEqual([])
    expect(second.logged.filter((line) => line.includes(MADE))).toHaveLength(1)
    second.connections.connected(SITE, [ETH], 'asked')

    const third = start(dir)

    expect(third.connections.get(SITE, ETH)).toBeDefined()
    expect(third.logged.filter((line) => line.includes(MADE))).toHaveLength(0)
  })
})

describe('what is written down is never taken from a connection made after it', () => {
  it('stays written down while the file is still not read, and takes nothing of what the person did in that run', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    unreadable(dir)
    expect(() => { start(dir, triage).connections.forget(SITE) }).toThrow(ConnectionsOwed)

    const again = start(dir, triage)
    ownGroup(triage, SITE, 'site-9')
    again.connections.connected(SITE, [ETH], 'asked')
    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])
    expect(again.logged.join('\n')).not.toContain('dropped')

    readable(dir, [record(SITE, { switchedOff: ['sign'] }), record(OTHER)])
    const third = start(dir, triage)

    expect(third.connections.get(SITE, ETH)).toBeUndefined()
    expect(choiceHolders(triage)).toEqual([SITE])
  })

  it('stays written down at a start that finds no file, so a readable file put back later still has the forget made', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    unreadable(dir)
    expect(() => { start(dir, triage).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    rmSync(join(dir, CONNECTIONS_FILE))

    const empty = start(dir, triage)

    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])
    expect(codes(empty.problems)).toEqual([])
    expect(empty.logged.join('\n')).not.toContain('dropped')

    readable(dir, [record(SITE, { switchedOff: ['sign'], connectedAt: 500 }), record(OTHER, { connectedAt: 500 })])
    const back = start(dir, triage)

    expect(back.connections.get(SITE, ETH)).toBeUndefined()
    expect(back.connections.get(OTHER, ETH)).toBeDefined()
    expect(owedFile(dir)).toEqual([])
  })

  it('has no file to forget from at a start, so a connection made since stays once the file is read', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    const time = clock(1_000)
    unreadable(dir)
    expect(() => { start(dir, triage, { now: time.now }).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    rmSync(join(dir, CONNECTIONS_FILE))

    time.set(2_000)
    const empty = start(dir, triage, { now: time.now })
    empty.connections.connected(SITE, [ETH], 'asked')
    ownGroup(triage, SITE, 'site-1')
    time.set(3_000)
    const later = start(dir, triage, { now: time.now })

    expect(later.connections.get(SITE, ETH)).toMatchObject({ connectedAt: 2_000 })
    expect(choiceHolders(triage)).toEqual([SITE])
    expect(owedFile(dir)).toEqual([])
  })

  it('is dropped, and said so, when the person sets the file aside, so a connection made since stays', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    writeFileSync(join(dir, CONNECTIONS_FILE), '{')
    const first = start(dir, triage)
    expect(() => { first.connections.forget(SITE) }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])

    expect(first.connections.setAside().ok).toBe(true)

    expect(owedFile(dir)).toEqual([])
    expect(codes(first.problems)).toContain('connections-owed-dropped')
    first.connections.connected(SITE, [ETH], 'asked')
    const later = start(dir, triage)
    expect(later.connections.get(SITE, ETH)).toBeDefined()
    expect(later.logged.join('\n')).not.toContain(MADE)
  })

  it('stays written down when the set-aside could not be made', () => {
    const dir = folder()
    unreadable(dir)
    const first = start(dir)
    expect(() => { first.connections.forget(SITE) }).toThrow(ConnectionsOwed)
    // Sixty-four copies of other bytes use up the names a set-aside may take.
    for (let n = 1; n <= 64; n += 1) writeFileSync(join(dir, `connections.set-aside-${String(n)}.json`), `other ${String(n)}`)
    const copyFails = createConnections({ dir, triage: createTriageStore({ log: () => {} }), log: () => {} })

    expect(copyFails.setAside()).toEqual({ ok: false, reason: 'copy-failed' })

    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])
  })
})

describe('a forget that is written down and made more than once', () => {
  // A payment whose write does not land leaves the forget owed, so it is made again: each time it takes only what was made before it was written down.
  it('takes no connection and no switch-off made after the Delete when the first try to make it could not write the file', () => {
    const dir = folder()
    const time = clock(1_000)
    unreadable(dir)
    expect(() => { start(dir, undefined, time).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE, { switchedOff: ['sign'] }), record(OTHER)])
    const restore = refuseWrites(dir, CONNECTIONS_FILE)
    const second = start(dir, undefined, time)
    restore()
    expect(owedFile(dir)).toHaveLength(1)
    expect(codes(second.problems)).toContain('connections-owed-unpaid')

    time.set(2_000)
    second.connections.connected(SITE, [ETH], 'asked')
    second.connections.switchOff(SITE, ETH, 'sign')
    time.set(3_000)
    const third = start(dir, undefined, time)

    expect(third.connections.get(SITE, ETH)).toMatchObject({ connectedAt: 2_000, switchedOff: ['sign'] })
    expect(third.connections.get(OTHER, ETH)).toBeDefined()
    expect(owedFile(dir)).toEqual([])
  })

  it('is kept from taking an integration connected after the Delete by a Clear data of every site', () => {
    const dir = folder()
    const time = clock(1_000)
    unreadable(dir)
    expect(() => { start(dir, undefined, time).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE), record(FEED), record(OTHER)])
    const restore = refuseWrites(dir, CONNECTIONS_FILE)
    const second = start(dir, undefined, time)
    restore()
    time.set(2_000)
    second.connections.connected(FEED, [ETH], 'asked')
    second.connections.switchOff(FEED, ETH, 'sign')

    second.connections.forgetAllSites()

    expect(fileRecords(dir)).toEqual([FEED])
    expect(second.connections.get(FEED, ETH)?.switchedOff).toEqual(['sign'])
    expect(owedFile(dir)).toEqual([])
  })

  it('is reported, and not as made, when the payment landed and the list could not be told so; the next start takes no switch-off made since', () => {
    const dir = folder()
    const time = clock(1_000)
    unreadable(dir)
    expect(() => { start(dir, undefined, time).connections.forgetAllSites() }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE), record(OTHER)])
    const restore = refuseWrites(dir, CONNECTIONS_OWED_FILE)
    const second = start(dir, undefined, time)
    restore()

    expect(fileRecords(dir)).toEqual([])
    expect(owedFile(dir)).toHaveLength(1)
    expect(codes(second.problems)).toContain('connections-owed-unpaid')
    expect(second.logged.join('\n')).not.toContain(MADE)
    time.set(2_000)
    second.connections.connected(OTHER, [ETH], 'asked')
    second.connections.switchOff(OTHER, ETH, 'sign')
    time.set(3_000)
    const third = start(dir, undefined, time)

    expect(third.connections.get(OTHER, ETH)?.switchedOff).toEqual(['sign'])
    expect(owedFile(dir)).toEqual([])
    expect(third.logged.join('\n')).toContain(MADE)
  })

  it('is told as kept, not as dropped, when the set-aside of the file could not take it off the list; a connection made since stays', () => {
    const dir = folder()
    const time = clock(1_000)
    writeFileSync(join(dir, CONNECTIONS_FILE), '{')
    const first = start(dir, undefined, time)
    expect(() => { first.connections.forget(SITE) }).toThrow(ConnectionsOwed)
    const restore = refuseWrites(dir, CONNECTIONS_OWED_FILE)

    expect(first.connections.setAside().ok).toBe(true)
    restore()

    expect(owedFile(dir)).toHaveLength(1)
    expect(codes(first.problems)).not.toContain('connections-owed-dropped')
    expect(codes(first.problems)).toContain('connections-owed-unpaid')
    expect(first.logged.join('\n')).not.toContain('written down Delete or Clear data of wallet connections dropped')
    time.set(2_000)
    first.connections.connected(SITE, [ETH], 'asked')
    first.connections.switchOff(SITE, ETH, 'sign')
    time.set(3_000)
    const later = start(dir, undefined, time)

    expect(later.connections.get(SITE, ETH)?.switchedOff).toEqual(['sign'])
    expect(owedFile(dir)).toEqual([])
  })

  it('still takes every record made at or before the time it was written down, and none made after', () => {
    const dir = folder()
    readable(dir, [record(SITE, { connectedAt: 999 }), record(FEED, { connectedAt: 1_000 }), record(SCORES, { connectedAt: 1_001 }), record(OTHER)])
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":1,"origins":["principals @1000 https://shop.example #feed #scores"]}')

    start(dir, undefined, clock(2_000))

    expect(fileRecords(dir)).toEqual([SITE, SCORES, OTHER])
    expect(owedFile(dir)).toEqual([])
  })

  it('does not read an entry with no time: it stays on the list, takes nothing, and is told to a report', () => {
    const dir = folder()
    readable(dir, [record(SITE, { connectedAt: 999 }), record(FEED, { connectedAt: 1 }), record(OTHER)])
    const unstamped = ['site https://shop.example', 'principals integration:https://shop.example#feed', '*', 'every-site']
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), JSON.stringify({ version: 1, origins: unstamped }))

    const { problems, logged } = start(dir, undefined, clock(2_000))

    expect(fileRecords(dir)).toEqual([SITE, FEED, OTHER])
    expect(owedFile(dir)).toEqual(unstamped)
    expect(codes(problems)).toContain('connections-owed-unpaid')
    expect(logged.join('\n')).toContain('this version does not know how to make it')
  })
})

describe('a forget written down, when the list of them cannot be read at one start', () => {
  // The list is a file of a version this build does not read, standing where it was; the function returned puts the list back. A record made before the Delete is then live, and
  // a change to it must carry the time of the change, so that the forget, read at a later start, does not take what the person did since.
  function hideList (dir: string): () => void {
    const text = readFileSync(join(dir, CONNECTIONS_OWED_FILE), 'utf8')
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":2,"origins":[]}')
    return () => { writeFileSync(join(dir, CONNECTIONS_OWED_FILE), text) }
  }
  /** A Delete of SITE at 100 while the file cannot be read, then a start at 210 that reads the file but not the list. */
  function laterStart (records: readonly unknown[]): { dir: string, time: ReturnType<typeof clock>, second: ReturnType<typeof start>, restore: () => void } {
    const dir = folder()
    const time = clock(100)
    unreadable(dir)
    expect(() => { start(dir, undefined, time).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, records)
    const restore = hideList(dir)
    time.set(210)
    return { dir, time, second: start(dir, undefined, time), restore }
  }

  it('tells a report that some could not be taken off the list, as a number it cannot know, when the set-aside of the file cannot read the list', () => {
    const dir = folder()
    writeFileSync(join(dir, CONNECTIONS_FILE), '{')
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    hideList(dir)

    const blocked = start(dir)
    expect(blocked.connections.setAside().ok).toBe(true)

    expect(codes(blocked.problems)).toContain('connections-owed-unpaid')
    expect(blocked.problems.find((problem) => problem.code === 'connections-owed-unpaid')?.detail).toContain('an unknown number')
    expect(codes(blocked.problems)).not.toContain('connections-owed-dropped')
    expect(blocked.logged.join('\n')).toContain('could not be taken off the list')
  })

  it('takes no switch-off made in place at that start', () => {
    const { dir, time, second, restore } = laterStart([record(SITE, { connectedAt: 50 }), record(OTHER, { connectedAt: 50 })])
    expect(second.connections.get(SITE, ETH)).toBeDefined()

    second.connections.switchOff(SITE, ETH, 'sign')
    restore()
    time.set(300)
    const third = start(dir, undefined, time)

    expect(third.connections.get(SITE, ETH)).toMatchObject({ connectedAt: 210, switchedOff: ['sign'] })
    expect(third.connections.get(OTHER, ETH)).toMatchObject({ connectedAt: 50 })
    expect(owedFile(dir)).toEqual([])
  })

  it('takes no switch-on made in place at that start', () => {
    const { dir, time, second, restore } = laterStart([record(SITE, { connectedAt: 50, switchedOff: ['sign', 'addresses'] })])

    second.connections.switchOn(SITE, ETH, 'sign')
    restore()
    time.set(300)
    const third = start(dir, undefined, time)

    expect(third.connections.get(SITE, ETH)).toMatchObject({ connectedAt: 210, switchedOff: ['addresses'] })
  })

  it('takes no switch-off of a group the record already holds off, which is what a site disconnecting itself says', () => {
    const { dir, time, second, restore } = laterStart([record(SITE, { connectedAt: 50, switchedOff: ['addresses', 'sign'] })])

    second.connections.switchOff(SITE, ETH, 'addresses')
    second.connections.switchOff(SITE, ETH, 'sign')
    restore()
    time.set(300)
    const third = start(dir, undefined, time)

    expect(third.connections.get(SITE, ETH)).toMatchObject({ connectedAt: 210, switchedOff: ['addresses', 'sign'] })
  })

  it('keeps the time a record was connected at when the list can be read, so the payment still takes what the Delete was for', () => {
    const dir = folder()
    const time = clock(100)
    readable(dir, [record(OTHER, { connectedAt: 50 })])
    const first = start(dir, undefined, time)
    time.set(210)

    first.connections.switchOff(OTHER, ETH, 'sign')

    expect(first.connections.get(OTHER, ETH)).toMatchObject({ connectedAt: 50, switchedOff: ['sign'] })
  })
})

describe('a forget written down again', () => {
  it('is on the list once, with the newest time, however many times the person deletes the site while the file cannot be read', () => {
    const dir = folder()
    const time = clock(100)
    unreadable(dir)
    const { connections } = start(dir, undefined, time)
    for (const at of [100, 200, 300]) {
      time.set(at)
      expect(() => { connections.forget(SITE) }).toThrow(ConnectionsOwed)
      expect(() => { connections.forget(OTHER) }).toThrow(ConnectionsOwed)
    }

    expect(owedFile(dir)).toEqual(['site @300 https://shop.example', 'site @300 https://other.example'])
  })

  it('takes what was made before the newest time, which is everything the older writing took', () => {
    const dir = folder()
    const time = clock(100)
    unreadable(dir)
    const { connections } = start(dir, undefined, time)
    expect(() => { connections.forget(SITE) }).toThrow(ConnectionsOwed)
    time.set(200)
    expect(() => { connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE, { connectedAt: 150 }), record(OTHER, { connectedAt: 150 })])

    start(dir, undefined, clock(300))

    expect(fileRecords(dir)).toEqual([OTHER])
  })
})

describe('a Delete of the most integrations a site can have', () => {
  // A manifest holds up to 16 integrations, each with an id of up to 40 characters.
  const ids = Array.from({ length: 16 }, (_, at) => `${'i'.repeat(38)}${String(at).padStart(2, '0')}`)
  const principals = ids.map((id) => `integration:${SITE}#${id}`)

  it('is written down whole as the integrations that stay, and made at the first start that reads the file', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE, principals.slice(0, 15)) }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)[0]?.length).toBeGreaterThan(300)
    readable(dir, [record(SITE), ...principals.map((principal) => record(principal)), record(OTHER)])

    start(dir)

    expect(fileRecords(dir).sort()).toEqual([OTHER, ...principals.slice(0, 15)].sort())
    expect(owedFile(dir)).toEqual([])
  })

  it('is written down whole as the integrations removed, and made at the first start that reads the file', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forgetPrincipals(principals) }).toThrow(ConnectionsOwed)
    expect(owedFile(dir)[0]?.length).toBeGreaterThan(300)
    readable(dir, [record(SITE), ...principals.map((principal) => record(principal))])

    start(dir)

    expect(fileRecords(dir)).toEqual([SITE])
    expect(owedFile(dir)).toEqual([])
  })
})

describe('a Delete of the integrations of one site that were removed', () => {
  const MANY = Array.from({ length: 7 }, (_, at) => `integration:${SITE}#integration-${String(at)}`)

  it('is written down whole for seven principals of one origin, and made at the first start that reads the file', () => {
    const dir = folder()
    unreadable(dir)
    const { connections } = start(dir)

    expect(() => { connections.forgetPrincipals(MANY) }).toThrow(ConnectionsOwed)

    const entries = owedFile(dir)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.length).toBeLessThan(200)
    readable(dir, [...MANY.map((principal) => record(principal)), record(SITE), record(OTHER)])
    start(dir)
    expect(fileRecords(dir)).toEqual([SITE, OTHER])
  })
})

describe('what is written down and cannot be made', () => {
  it('is told as a Delete that forgot nothing when it could not be written down', () => {
    const dir = folder()
    const triage = createTriageStore({ log: () => {} })
    ownGroup(triage, SITE, 'site-1')
    unreadable(dir)
    mkdirSync(join(dir, CONNECTIONS_OWED_FILE))
    const { connections, logged } = start(dir, triage)
    connections.connected(SITE, [ETH], 'asked')

    const forgetting = (): void => { connections.forget(SITE) }
    expect(forgetting).toThrow(ConnectionsNotRead)
    expect(forgetting).not.toThrow(ConnectionsOwed)

    expect(choiceHolders(triage)).toEqual([SITE])
    expect(connections.get(SITE, ETH)).toBeDefined()
    expect(logged.some((line) => line.includes('could not be written down, so nothing was forgotten'))).toBe(true)
  })

  it('is told as one that forgot nothing when the forget is too long to write down', () => {
    const dir = folder()
    unreadable(dir)
    const { connections } = start(dir)
    const staying = Array.from({ length: 90 }, (_, at) => `integration:${SITE}#integration-number-${String(at)}`)

    expect(() => { connections.forget(SITE, staying) }).toThrow(ConnectionsNotRead)
    expect(() => { connections.forget(SITE, staying) }).not.toThrow(ConnectionsOwed)
    expect(owedFile(dir)).toEqual([])
  })

  it('stays written down, is noted, and is made at the next start, when the file could not be written at this one', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE), record(OTHER)])

    const refusing = start(dir, createTriageStore({ log: () => {} }), { maxFileBytes: 10 })

    expect(owedFile(dir)).toEqual(['site @1000 https://shop.example'])
    expect(codes(refusing.problems)).toContain('connections-owed-unpaid')
    expect(refusing.problems.find((problem) => problem.code === 'connections-owed-unpaid')?.summary).toBe(CONNECTIONS_OWED_UNPAID_WORDS)
    expect(fileRecords(dir)).toEqual([SITE, OTHER])

    start(dir)

    expect(owedFile(dir)).toEqual([])
    expect(fileRecords(dir)).toEqual([OTHER])
  })

  it('is kept as written when this version does not know it, and nothing is forgotten by it', () => {
    const dir = folder()
    readable(dir, [record(SITE)])
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":1,"origins":["later-kind https://shop.example"]}')

    const { connections, logged, problems } = start(dir)

    expect(connections.get(SITE, ETH)).toBeDefined()
    expect(owedFile(dir)).toEqual(['later-kind https://shop.example'])
    expect(logged.join('\n')).toContain('this version does not know how to make it')
    expect(codes(problems)).toContain('connections-owed-unpaid')
  })

  it('is dropped by a Clear data of every site that reads the file, after the attempt to make it', () => {
    const dir = folder()
    readable(dir, [record(SITE), record(OTHER)])
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":1,"origins":["later-kind https://shop.example","principals @1000 https://shop.example #scores"]}')
    const { connections, logged } = start(dir)
    expect(owedFile(dir)).toEqual(['later-kind https://shop.example'])

    connections.forgetAllSites()

    expect(owedFile(dir)).toEqual([])
    expect(fileRecords(dir)).toEqual([])
    expect(logged.some((line) => line.includes('1 written down Delete or Clear data of wallet connections dropped: every site was forgotten'))).toBe(true)
  })

  it('keeps Clear data of every site from being reported done while the file still holds the sites', () => {
    const dir = folder()
    readable(dir, [record(SITE), record(OTHER)])
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":1,"origins":["later-kind https://shop.example"]}')
    const refusing = start(dir, createTriageStore({ log: () => {} }), { maxFileBytes: 10 })

    expect(() => { refusing.connections.forgetAllSites() }).toThrow(/could not be saved/)

    expect(owedFile(dir)).toEqual(['later-kind https://shop.example'])
    expect(fileRecords(dir)).toEqual([SITE, OTHER])
  })
})

describe('a Delete of a file that is read', () => {
  it('is not reported done while the file cannot be written, at the first try or the next', () => {
    const dir = folder()
    readable(dir, [record(SITE), record(OTHER)])
    const { connections, problems } = start(dir, createTriageStore({ log: () => {} }), { maxFileBytes: 10 })

    expect(() => { connections.forget(SITE) }).toThrow(/could not be saved/)
    expect(() => { connections.forget(SITE) }).toThrow(/could not be saved/)
    expect(() => { connections.forgetPrincipals([SITE]) }).toThrow(/could not be saved/)

    expect(codes(problems)).toEqual(['connections-unsaved'])
    expect(fileRecords(dir)).toEqual([SITE, OTHER])
    expect(start(dir).connections.get(SITE, ETH)).toBeDefined()
  })

  it.skipIf(!canRefuseAccess)('is reported done once a later try writes the file', () => {
    const dir = folder()
    readable(dir, [record(SITE), record(OTHER)])
    const { connections } = start(dir)
    chmodSync(dir, 0o500)
    try {
      expect(() => { connections.forget(SITE) }).toThrow(/could not be saved/)
    } finally {
      chmodSync(dir, 0o700)
    }

    expect(() => { connections.forget(SITE) }).not.toThrow()

    expect(fileRecords(dir)).toEqual([OTHER])
  })
})

describe('what a report says', () => {
  it('has a note for a forget written down, in words that name no site, no path and no address', () => {
    const dir = folder()
    unreadable(dir)
    const { connections, problems, logged } = start(dir)

    expect(() => { connections.forget(SITE) }).toThrow(ConnectionsOwed)

    expect(codes(problems)).toEqual(['connections-blocked', 'connections-owed'])
    const owed = problems.find((problem) => problem.code === 'connections-owed')
    expect(owed?.summary).toBe(CONNECTIONS_OWED_WORDS)
    for (const words of [CONNECTIONS_OWED_WORDS, CONNECTIONS_OWED_DROPPED_WORDS, CONNECTIONS_OWED_UNPAID_WORDS]) {
      expect(words.length).toBeLessThanOrEqual(SUMMARY_CHARS)
      expect(words).not.toContain('shop.example')
      expect(words).not.toContain(dir)
    }
    expect(owed?.detail).not.toContain(dir)
    expect(logged.some((line) => line.includes('is written down, to be made at the first start that reads the file'))).toBe(true)
  })

  it('has a line when it is made, and none for a start with nothing written down', () => {
    const dir = folder()
    unreadable(dir)
    expect(() => { start(dir).connections.forget(SITE) }).toThrow(ConnectionsOwed)
    readable(dir, [record(SITE), record(OTHER)])

    const paying = start(dir)
    expect(paying.logged.filter((line) => line.includes(MADE))).toEqual([`[wallet] 1 ${MADE}`])

    const quiet = start(dir)
    expect(quiet.logged).toEqual([])
    expect(quiet.problems).toEqual([])
  })
})

describe('the entry of a forget', () => {
  it('is read back as it was written, with its time and the principals of the site\'s own integrations short', () => {
    const extension = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    const entry = entryOf({ kind: 'site', origin: SITE, keeping: [SCORES, extension, FEED], at: 1_000 })
    expect(entry).toBe(`site @1000 https://shop.example ${extension} #feed #scores`)
    expect(forgetOf(entry ?? '')).toEqual({ kind: 'site', origin: SITE, keeping: [extension, FEED, SCORES], at: 1_000 })
    expect(entryOf({ kind: 'principals', principals: [SCORES, OTHER], at: 7 })).toBe('principals @7 https://shop.example https://other.example #scores')
    expect(forgetOf(entryOf({ kind: 'principals', principals: [SCORES, OTHER], at: 7 }) ?? '')).toEqual({ kind: 'principals', principals: [OTHER, SCORES], at: 7 })
    expect(forgetOf(entryOf({ kind: 'principals', principals: [OTHER], at: 7 }) ?? '')).toEqual({ kind: 'principals', principals: [OTHER], at: 7 })
    expect(forgetOf(entryOf({ kind: 'every-site', at: 9 }) ?? '')).toEqual({ kind: 'every-site', at: 9 })
  })

  it('writes the principals of one origin\'s integrations once, so that many of them fit', () => {
    const many = Array.from({ length: 12 }, (_, at) => `integration:${SITE}#integration-${String(at)}`)
    expect(entryOf({ kind: 'principals', principals: many, at: 1_000 })?.length).toBeLessThan(300)
  })

  it('is none for an entry with no time, which this version never wrote', () => {
    expect(forgetOf('site https://shop.example #feed')).toBeUndefined()
    expect(forgetOf(`principals ${SCORES} ${OTHER}`)).toBeUndefined()
    expect(forgetOf('*')).toBeUndefined()
    expect(forgetOf('every-site')).toBeUndefined()
  })

  it('is none for a forget that has a space in a part, and for words this version did not write', () => {
    expect(entryOf({ kind: 'principals', principals: ['a b'], at: 1 })).toBeUndefined()
    expect(entryOf({ kind: 'principals', principals: [], at: 1 })).toBeUndefined()
    expect(forgetOf('principals')).toBeUndefined()
    expect(forgetOf('principals @1 https://shop.example')).toBeUndefined()
    expect(forgetOf('site')).toBeUndefined()
    expect(forgetOf('site @1')).toBeUndefined()
    expect(forgetOf('every-site')).toBeUndefined()
    expect(forgetOf('later-kind https://shop.example')).toBeUndefined()
    expect(forgetOf('site  https://shop.example')).toBeUndefined()
  })
})
