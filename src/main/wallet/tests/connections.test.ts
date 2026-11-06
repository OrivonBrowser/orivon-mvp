import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { allocateGroup, choiceFor, setSiteChoice } from '../../../wallet/address-groups.js'
import type { TriageEdit } from '../../../wallet/address-groups.js'
import { CONNECTIONS_FILE, createConnections } from '../connections.js'
import type { ConnectionsProblem } from '../connections.js'
import { createTriageStore } from '../triage-store.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const LOCAL = 'http://127.0.0.1:8080'
const INTEGRATION = 'integration:https://shop.example#scores'
const ETH = 'ETH_0_1'
const canRefuseAccess = process.platform !== 'win32' && process.getuid?.() !== 0

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'connections-')); dirs.push(dir); return dir }

function made (dir?: string) {
  const triage = createTriageStore({ log: () => {} })
  const connections = createConnections({ ...(dir === undefined ? {} : { dir }), triage, now: () => 1_000, log: () => {} })
  return { triage, connections }
}

const THIRD = 'https://third.example'
const fileText = (dir: string): string => readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')
const fileRecords = (dir: string): Array<Record<string, unknown>> => (JSON.parse(fileText(dir)) as { records: Array<Record<string, unknown>> }).records
const record = (principal: string, code = ETH, rest: Record<string, unknown> = {}): Record<string, unknown> => ({ principal, code, connectedAt: 1, how: 'asked', switchedOff: [], ...rest })
/** A record of a caller and a code that this build cannot read: its `how` is no way it knows. */
const rejected = (principal: string, code = ETH): Record<string, unknown> => record(principal, code, { how: 'trusted' })
/** A folder holding a connections file of `records`, with the members `top` beside them. */
function filed (records: readonly unknown[], top: Record<string, unknown> = {}): string {
  const dir = folder()
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, ...top, records }))
  return dir
}
function reported (dir: string) {
  const problems: ConnectionsProblem[] = []
  const logged: string[] = []
  const triage = createTriageStore({ log: () => {} })
  const connections = createConnections({ dir, triage, now: () => 1_000, log: (message) => { logged.push(message) }, noteProblem: (problem) => { problems.push(problem) } })
  return { connections, problems, logged, triage }
}

/** A caller given a group of its own for ETH_0_1. */
function ownGroup (triage: ReturnType<typeof made>['triage'], principal: string, id: string): number | undefined {
  const edit = triage.edit((state): TriageEdit => {
    const group = allocateGroup(state, { id, label: `Separate for ${principal}`.slice(0, 60), codes: [ETH] })
    return group.ok ? setSiteChoice(group.state, { principal, code: ETH, groupId: id }) : group
  })
  expect(edit.ok).toBe(true)
  return triage.state().groups.find((group) => group.id === id)?.indexes[ETH]
}

describe('the record of a connection', () => {
  it('holds how each caller came to be connected, and a switch-off, per code', () => {
    const { connections } = made()
    connections.connected(SITE, [ETH, 'BTC_0_1'], 'level-4')
    connections.switchOff(SITE, ETH, 'sign')
    expect(connections.get(SITE, ETH)).toEqual({ principal: SITE, code: ETH, connectedAt: 1_000, how: 'level-4', switchedOff: ['sign'] })
    expect(connections.get(SITE, 'BTC_0_1')).toMatchObject({ how: 'level-4', switchedOff: [] })
    expect(connections.get(OTHER, ETH)).toBeUndefined()
  })

  it('remembers a switch-off for a caller that was never recorded, because a grant switched off leaves nothing behind', () => {
    const { connections } = made()
    connections.switchOff(SITE, ETH, 'sign')
    expect(connections.get(SITE, ETH)).toMatchObject({ how: 'asked', switchedOff: ['sign'] })
  })

  it('ends the switch-off of a group only when the person switches that group on, never when the caller is connected again', () => {
    const { connections } = made()
    connections.connected(SITE, [ETH], 'level-4')
    connections.switchOff(SITE, ETH, 'addresses')
    connections.switchOff(SITE, ETH, 'sign')
    connections.connected(SITE, [ETH], 'asked')
    expect(connections.get(SITE, ETH)?.switchedOff).toEqual(['addresses', 'sign'])
    connections.switchOn(SITE, ETH, 'sign')
    expect(connections.get(SITE, ETH)).toMatchObject({ how: 'asked', switchedOff: ['addresses'] })
    expect(connections.isSwitchedOff(SITE, ETH, 'addresses')).toBe(true)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)
  })

  it('leaves an empty mark when the only group that was held is switched off and on', () => {
    const { connections } = made()
    connections.switchOff(SITE, ETH, 'addresses')
    connections.switchOn(SITE, ETH, 'addresses')
    expect(connections.get(SITE, ETH)?.switchedOff).toEqual([])
  })

  it('tells its listeners of each change', () => {
    const { connections } = made()
    let heard = 0
    const stop = connections.onChange(() => { heard += 1 })
    connections.connected(SITE, [ETH], 'asked')
    connections.switchOff(SITE, ETH, 'sign')
    stop()
    connections.switchOn(SITE, ETH, 'sign')
    expect(heard).toBe(2)
  })
})

describe('what is kept on disk', () => {
  it('survives a restart, switch-off included', () => {
    const dir = folder()
    const first = made(dir)
    first.connections.connected(SITE, [ETH], 'level-4')
    first.connections.switchOff(SITE, ETH, 'sign')
    const second = made(dir)
    expect(second.connections.get(SITE, ETH)).toMatchObject({ how: 'level-4', switchedOff: ['sign'] })
  })

  it('keeps nothing of a page whose grants are not written to disk either (this computer, plain http)', () => {
    const dir = folder()
    const { connections } = made(dir)
    connections.connected(LOCAL, [ETH], 'asked')
    connections.connected(SITE, [ETH], 'asked')
    expect(fileRecords(dir).map((record) => record['principal'])).toEqual([SITE])
    expect(connections.get(LOCAL, ETH)).toBeDefined()
  })

  it('writes nothing without a folder, as a private runtime has none', () => {
    const { connections } = made()
    connections.connected(SITE, [ETH], 'asked')
    expect(connections.list()).toHaveLength(1)
  })

  it.skipIf(!canRefuseAccess)('leaves a file it cannot copy aside as it is, and says so: what changes is held for this run only', () => {
    const dir = folder()
    const text = '{"version":1,"records":['
    writeFileSync(join(dir, CONNECTIONS_FILE), text)
    const logged: string[] = []
    chmodSync(dir, 0o500)
    let connections: ReturnType<typeof createConnections>
    try {
      connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: (message) => { logged.push(message) } })
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(logged.join('\n')).toContain('no copy of it could be made')
    expect(connections.marksUnknown(SITE)).toBe(true)
    connections.connected(OTHER, [ETH], 'asked')
    expect(connections.get(OTHER, ETH)).toBeDefined()
    expect(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')).toBe(text)
    expect(logged.join('\n')).toContain('nothing is written over it')
  })

  it.skipIf(!canRefuseAccess)('leaves a file it cannot read as it is as well', () => {
    const dir = folder()
    const path = join(dir, CONNECTIONS_FILE)
    const text = JSON.stringify({ version: 1, records: [{ principal: SITE, code: ETH, connectedAt: 1, how: 'asked', switchedOff: [] }] })
    writeFileSync(path, text)
    const logged: string[] = []
    chmodSync(path, 0o000)
    let connections: ReturnType<typeof createConnections>
    try {
      connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: (message) => { logged.push(message) } })
    } finally {
      chmodSync(path, 0o600)
    }
    connections.connected(OTHER, [ETH], 'asked')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(logged.join('\n')).toContain('could not be read')
  })
})

// A directory in the file's place cannot be read on any system, so these run wherever the suite does.
describe('a file that can neither be read nor set aside', () => {
  function blocked () {
    const dir = folder()
    mkdirSync(join(dir, CONNECTIONS_FILE))
    const logged: string[] = []
    const problems: Array<{ summary: string, code: string, detail: string }> = []
    const triage = createTriageStore({ log: () => {} })
    const connections = createConnections({ dir, triage, now: () => 1_000, log: (message) => { logged.push(message) }, noteProblem: (problem) => { problems.push(problem) } })
    return { dir, logged, problems, triage, connections }
  }

  it('says that what it remembers of the person\'s switch-offs is not known', () => {
    expect(made(folder()).connections.marksUnknown(SITE)).toBe(false)
    expect(made().connections.marksUnknown(SITE)).toBe(false)
    expect(blocked().connections.marksUnknown(SITE)).toBe(true)
    expect(blocked().connections.marksUnknown(INTEGRATION)).toBe(true)
  })

  it('writes the line that nothing is written over the file once, however many changes follow', () => {
    const { connections, logged } = blocked()
    connections.connected(OTHER, [ETH], 'asked')
    connections.switchOff(OTHER, ETH, 'sign')
    connections.switchOn(OTHER, ETH, 'sign')
    connections.connected(SITE, [ETH], 'asked')
    expect(logged.filter((line) => line.includes('nothing is written over it'))).toHaveLength(1)
    expect(connections.get(OTHER, ETH)).toBeDefined()
  })

  it('tells a report once, in words that name no path, and keeps the detail for the log', () => {
    const { connections, problems, dir } = blocked()
    connections.connected(OTHER, [ETH], 'asked')
    connections.switchOff(OTHER, ETH, 'sign')
    expect(problems).toHaveLength(1)
    expect(problems[0]?.code).toBe('connections-blocked')
    expect(problems[0]?.summary).not.toContain(dir)
    expect(problems[0]?.summary).toMatch(/switched off/i)
    expect(problems[0]?.detail).toContain('could not be read')
  })

  it('does not forget a site, and says so, because the file it would forget from was not read', () => {
    const { connections, triage, dir } = blocked()
    ownGroup(triage, SITE, 'site-1')
    connections.connected(SITE, [ETH], 'asked')
    expect(() => { connections.forget(SITE) }).toThrow(/could not be read/)
    expect(connections.get(SITE, ETH)).toBeDefined()
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([SITE])
    expect(statSync(join(dir, CONNECTIONS_FILE)).isDirectory()).toBe(true)
  })

  it('does not forget removed integrations either', () => {
    const { connections, triage } = blocked()
    ownGroup(triage, INTEGRATION, 'site-1')
    connections.connected(INTEGRATION, [ETH], 'asked')
    expect(() => { connections.forgetPrincipals([INTEGRATION]) }).toThrow(/could not be read/)
    expect(connections.get(INTEGRATION, ETH)).toBeDefined()
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([INTEGRATION])
  })

  it('does not forget every site, and nothing is spent of the choices', () => {
    const { connections, triage } = blocked()
    ownGroup(triage, SITE, 'site-1')
    connections.connected(SITE, [ETH], 'level-4')
    expect(() => { connections.forgetAllSites() }).toThrow(/could not be read/)
    expect(connections.get(SITE, ETH)).toBeDefined()
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([SITE])
  })
})

describe('forgetting a site', () => {
  it('drops the records, the switch-offs and the address choices of that site and its integrations, and no other site\'s', () => {
    const { connections, triage } = made()
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, OTHER, 'site-2')
    ownGroup(triage, INTEGRATION, 'site-3')
    connections.connected(SITE, [ETH], 'level-4')
    connections.switchOff(SITE, ETH, 'sign')
    connections.connected(OTHER, [ETH], 'asked')
    connections.connected(INTEGRATION, [ETH], 'asked')

    connections.forget(SITE)

    expect(connections.list().map((record) => record.principal)).toEqual([OTHER])
    expect(choiceFor(triage.state(), SITE, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), INTEGRATION, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), OTHER, ETH)).toBeDefined()
  })

  it('spares the integrations named in `keeping`: their record, switch-off and address choice stay with the integration that stays', () => {
    const { connections, triage } = made()
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, INTEGRATION, 'site-3')
    connections.connected(SITE, [ETH], 'level-4')
    connections.connected(INTEGRATION, [ETH], 'asked')
    connections.switchOff(INTEGRATION, ETH, 'sign')

    connections.forget(SITE, [INTEGRATION])

    expect(connections.list().map((record) => record.principal)).toEqual([INTEGRATION])
    expect(connections.get(INTEGRATION, ETH)?.switchedOff).toEqual(['sign'])
    expect(choiceFor(triage.state(), SITE, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), INTEGRATION, ETH)).toBeDefined()
  })

  it('takes back the record and address choice of only the integrations named, never the site\'s own or another integration\'s', () => {
    const { connections, triage } = made()
    const KEPT = 'integration:https://shop.example#feed'
    for (const [principal, id] of [[SITE, 'site-1'], [INTEGRATION, 'site-3'], [KEPT, 'site-4']] as const) {
      ownGroup(triage, principal, id)
      connections.connected(principal, [ETH], 'asked')
    }
    connections.switchOff(INTEGRATION, ETH, 'sign')

    connections.forgetPrincipals([INTEGRATION])

    expect(connections.list().map((record) => record.principal).sort()).toEqual([KEPT, SITE].sort())
    expect(choiceFor(triage.state(), INTEGRATION, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), SITE, ETH)).toBeDefined()
    expect(choiceFor(triage.state(), KEPT, ETH)).toBeDefined()
  })

  it('leaves the group\'s index spent, and a site that asks for an address of its own afterwards gets another, never the old', () => {
    const { connections, triage } = made()
    const before = ownGroup(triage, SITE, 'site-1')
    connections.connected(SITE, [ETH], 'asked')
    connections.forget(SITE)
    const counter = triage.state().next[ETH] ?? 0
    const after = ownGroup(triage, SITE, 'site-2')
    expect(counter).toBeGreaterThan(before ?? Infinity)
    expect(after).toBeGreaterThanOrEqual(counter)
    expect(after).not.toBe(before)
  })

  it('forgets nothing, and says so, when the address choices cannot be kept', () => {
    const { connections, triage } = made()
    ownGroup(triage, SITE, 'site-1')
    connections.connected(SITE, [ETH], 'asked')
    connections.switchOff(SITE, ETH, 'sign')
    const refusing = createConnections({ triage: { state: triage.state, edit: () => ({ ok: false, reason: 'unwritable' }) }, log: () => {} })
    refusing.switchOff(SITE, ETH, 'sign')
    expect(() => { refusing.forget(SITE) }).toThrow(/could not be forgotten/)
    expect(refusing.get(SITE, ETH)?.switchedOff).toEqual(['sign'])
  })
})

describe('forgetting every site', () => {
  it('drops the records and address choices of every site and keeps an integration\'s', () => {
    const { connections, triage } = made()
    ownGroup(triage, SITE, 'site-1')
    ownGroup(triage, OTHER, 'site-2')
    ownGroup(triage, INTEGRATION, 'site-3')
    connections.connected(SITE, [ETH], 'level-4')
    connections.switchOff(OTHER, ETH, 'sign')
    connections.connected(INTEGRATION, [ETH], 'asked')

    connections.forgetAllSites()

    expect(connections.list().map((record) => record.principal)).toEqual([INTEGRATION])
    expect(triage.state().choices.map((choice) => choice.principal)).toEqual([INTEGRATION])
  })

  it('does not lower a counter', () => {
    const { connections, triage } = made()
    ownGroup(triage, SITE, 'site-1')
    const counters = triage.state().next
    connections.forgetAllSites()
    expect(triage.state().next).toEqual(counters)
  })
})

describe('a record this build cannot read', () => {
  it('stays in the file as written through every save, beside the marks it can read, and makes the marks of the site it names unknown and no other site\'s', () => {
    const odd = '{ "principal" : "https:\\/\\/other.example", "code": "ETH_0_1", "connectedAt": 1, "how": "trusted" }'
    const dir = folder()
    writeFileSync(join(dir, CONNECTIONS_FILE), `{"version":1,"records":[${JSON.stringify(record(SITE, ETH, { switchedOff: ['sign'] }))},${odd}]}`)
    const { connections } = made(dir)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(connections.marksUnknown(SITE)).toBe(false)
    expect(connections.marksUnknown(OTHER)).toBe(true)
    expect(connections.marksUnknown(THIRD)).toBe(false)

    connections.connected(THIRD, [ETH], 'asked')

    expect(fileText(dir)).toContain(odd)
    expect(fileRecords(dir).map((each) => each['principal'])).toEqual([SITE, OTHER, THIRD])
    const again = made(dir).connections
    expect(again.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(again.marksUnknown(OTHER)).toBe(true)
  })

  it('does not take a switch-off it cannot read as not set: the site it names is not known to have it on, and a mark written meanwhile is not written beside it', () => {
    const dir = filed([record(SITE, 'BTC_0_1', { switchedOff: ['sign'] }), rejected(SITE)])
    const { connections } = made(dir)
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(connections.marksUnknown(OTHER)).toBe(false)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)

    connections.switchOff(SITE, ETH, 'sign')
    connections.connected(SITE, [ETH], 'asked')

    expect(fileRecords(dir).filter((each) => each['principal'] === SITE && each['code'] === ETH)).toEqual([rejected(SITE)])
    expect(fileRecords(dir).some((each) => each['code'] === 'BTC_0_1')).toBe(true)
    expect(made(dir).connections.marksUnknown(SITE)).toBe(true)
  })

  it('makes the marks of a site\'s integrations unknown for a record that names one of them, and not the site\'s own', () => {
    const { connections } = made(filed([rejected(INTEGRATION)]))
    expect(connections.marksUnknown(INTEGRATION)).toBe(true)
    expect(connections.marksUnknown(SITE)).toBe(false)
    expect(connections.marksUnknown('integration:https://shop.example#feed')).toBe(false)
  })

  it.each([
    ['a number', 7],
    ['null', null],
    ['a list', [SITE]],
    ['a record with no principal', { code: ETH, connectedAt: 1, how: 'asked' }],
    ['a principal of a kind it does not know', rejected('future:thing')],
    ['a principal that is no text', { ...record(SITE), principal: 7 }]
  ])('makes every site\'s marks unknown when the record names none it can tell: %s', (_name, item) => {
    const { connections } = made(filed([record(SITE), item]))
    for (const principal of [SITE, OTHER, THIRD, INTEGRATION]) expect(connections.marksUnknown(principal)).toBe(true)
  })

  it('reads the site a record names in another spelling', () => {
    const { connections } = made(filed([rejected('https://Shop.Example'), rejected('integration:https://third.EXAMPLE#scores')]))
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(connections.marksUnknown('integration:https://third.example#scores')).toBe(true)
    expect(connections.marksUnknown(THIRD)).toBe(false)
    expect(connections.marksUnknown(OTHER)).toBe(false)
  })

  it('reads a record with a key it does not know, honours its marks, and writes the key back with every change to it and the file\'s own members with the file', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['sign'], future: { a: [1, 2] } })], { note: 'kept' })
    const { connections } = made(dir)
    expect(connections.marksUnknown(SITE)).toBe(false)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)

    connections.switchOff(SITE, ETH, 'addresses')
    connections.connected(OTHER, [ETH], 'asked')

    const written = JSON.parse(fileText(dir)) as { note: string, records: Array<Record<string, unknown>> }
    expect(written.note).toBe('kept')
    expect(written.records[0]).toMatchObject({ principal: SITE, switchedOff: ['sign', 'addresses'], future: { a: [1, 2] } })
  })

  it('reads the first of a caller and code the file repeats, keeps the repeat, and does not know the site\'s marks', () => {
    const dir = filed([record(SITE, ETH), record(SITE, ETH, { switchedOff: ['sign'] })])
    const { connections } = made(dir)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)
    expect(connections.marksUnknown(SITE)).toBe(true)

    connections.connected(SITE, [ETH], 'asked')

    expect(fileRecords(dir)).toHaveLength(2)
    expect(made(dir).connections.marksUnknown(SITE)).toBe(true)
  })

  it('reads the newest records past the most it holds, keeps the others as the file has them, and does not know their sites\' marks', () => {
    const minimal = (n: number): string => `{"principal":"https://s${String(n)}.io","code":"ETH_0_1","connectedAt":1,"how":"asked"}`
    const dir = folder()
    writeFileSync(join(dir, CONNECTIONS_FILE), `{"version":1,"records":[${Array.from({ length: 100_002 }, (_, n) => minimal(n)).join(',')}]}`)
    const { connections } = made(dir)
    expect(connections.list()).toHaveLength(100_000)
    expect(connections.get('https://s0.io', ETH)).toBeUndefined()
    expect(connections.get('https://s2.io', ETH)).toBeDefined()
    expect(connections.marksUnknown('https://s0.io')).toBe(true)
    expect(connections.marksUnknown('https://s1.io')).toBe(true)
    expect(connections.marksUnknown('https://s2.io')).toBe(false)
  }, 30_000)

  it('tells a report how many records it keeps, in words that name no path or site, and nothing when it keeps none', () => {
    const dir = filed([record(SITE), rejected(OTHER), 7, record(THIRD), record(THIRD)])
    const { problems } = reported(dir)
    expect(problems).toHaveLength(1)
    expect(problems[0]?.code).toBe('connections-kept')
    expect(problems[0]?.summary).toMatch(/\b3 records\b/)
    expect(problems[0]?.summary).not.toContain(dir)
    expect(problems[0]?.summary).not.toContain('example')
    expect(reported(filed([record(SITE)])).problems).toEqual([])
    expect(reported(filed([rejected(SITE)])).problems[0]?.summary).toMatch(/\b1 record\b/)
  })
})

describe('a file that is not one this build reads at all', () => {
  it.each([
    ['text that is no JSON', '{"version":1,"rec'],
    ['a version it does not read', '{"version":2,"records":[]}'],
    ['no list of records', '{"version":1}'],
    ['a list', '[]']
  ])('keeps a copy, leaves it as it is however it changes afterwards, and does not know any site\'s marks, now or at the next start: %s', (_name, text) => {
    const dir = folder()
    writeFileSync(join(dir, CONNECTIONS_FILE), text)
    const { connections, problems } = reported(dir)
    for (const principal of [SITE, OTHER, INTEGRATION]) expect(connections.marksUnknown(principal)).toBe(true)

    connections.connected(SITE, [ETH], 'asked')
    connections.switchOff(SITE, ETH, 'sign')

    expect(fileText(dir)).toBe(text)
    const copies = readdirSync(dir).filter((name) => name !== CONNECTIONS_FILE)
    expect(copies).toHaveLength(1)
    expect(readFileSync(join(dir, copies[0] ?? ''), 'utf8')).toBe(text)
    expect(problems.map((problem) => problem.code)).toEqual(['connections-blocked'])
    expect(made(dir).connections.marksUnknown(SITE)).toBe(true)
  })
})

describe('forgetting what a file kept', () => {
  const unreadableInSite = (): string => filed([
    record(SITE, ETH, { switchedOff: ['sign'] }),
    record(SITE, ETH),
    rejected(SITE, 'BTC_0_1'),
    rejected('integration:https://Shop.example#scores'),
    rejected(OTHER),
    record(OTHER, 'BTC_0_1')
  ])

  it('takes with a Delete every record under the site, the repeats and the ones it cannot read included, and no other site\'s, across a restart', () => {
    const dir = unreadableInSite()
    made(dir).connections.forget(SITE)

    expect(fileRecords(dir)).toEqual([rejected(OTHER), record(OTHER, 'BTC_0_1')])
    const again = made(dir).connections
    expect(again.get(SITE, ETH)).toBeUndefined()
    expect(again.marksUnknown(SITE)).toBe(false)
    expect(again.marksUnknown(OTHER)).toBe(true)
  })

  it('spares what names an integration that stays, and the marks of that integration stay unknown', () => {
    const dir = filed([record(SITE), rejected(INTEGRATION), rejected('integration:https://shop.example#feed')])
    made(dir).connections.forget(SITE, [INTEGRATION])

    expect(fileRecords(dir)).toEqual([rejected(INTEGRATION)])
    const again = made(dir).connections
    expect(again.marksUnknown(INTEGRATION)).toBe(true)
    expect(again.marksUnknown(SITE)).toBe(false)
  })

  it('takes back only what names a removed integration, and what it cannot tell a name for stays', () => {
    const dir = filed([rejected(INTEGRATION), rejected(SITE), 7, rejected('integration:https://shop.example#feed')])
    made(dir).connections.forgetPrincipals([INTEGRATION])
    expect(fileRecords(dir)).toEqual([rejected(SITE), 7, rejected('integration:https://shop.example#feed')])
  })

  it('takes with Clear data the records of every site, and leaves an integration\'s and what names nothing', () => {
    const dir = filed([record(SITE), rejected(OTHER), rejected(INTEGRATION), 7, record(INTEGRATION, 'BTC_0_1')])
    made(dir).connections.forgetAllSites()
    expect(fileRecords(dir)).toEqual([rejected(INTEGRATION), 7, record(INTEGRATION, 'BTC_0_1')])
  })
})
