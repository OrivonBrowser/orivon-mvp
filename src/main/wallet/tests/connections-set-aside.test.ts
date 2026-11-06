import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CONNECTIONS_BLOCKED_WORDS, CONNECTIONS_FILE, createConnections } from '../connections.js'
import type { ConnectionsProblem } from '../connections.js'
import { CONNECTIONS_UNSAVED_WORDS, connectionsKeptWords } from '../connections-words.js'
import type { Copier } from '../durable-copy.js'
import { createTriageStore } from '../triage-store.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const THIRD = 'https://third.example'
const INTEGRATION = 'integration:https://shop.example#scores'
const ETH = 'ETH_0_1'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const record = (principal: string, code = ETH, rest: Record<string, unknown> = {}): Record<string, unknown> => ({ principal, code, connectedAt: 1, how: 'asked', switchedOff: [], ...rest })
const rejected = (principal: string, code = ETH): Record<string, unknown> => record(principal, code, { how: 'trusted' })

function filed (records: readonly unknown[], top: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'connections-aside-'))
  dirs.push(dir)
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, ...top, records }))
  return dir
}

function opened (dir: string, extra: { copier?: Copier, maxFileBytes?: number } = {}) {
  const problems: ConnectionsProblem[] = []
  const logged: string[] = []
  const connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: (message) => { logged.push(message) }, noteProblem: (problem) => { problems.push(problem) }, ...extra })
  return { connections, problems, logged }
}

const text = (dir: string): string => readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')
const written = (dir: string): { records: Array<Record<string, unknown>>, [member: string]: unknown } => JSON.parse(text(dir)) as { records: Array<Record<string, unknown>> }
const copies = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith('connections.set-aside-'))

describe('a record with a key this build does not know', () => {
  it('is listed with its site, counted in the report, and leaves with its key on the person\'s say, after which the site\'s marks are known', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['sign'], paused: true }), record(OTHER)])
    const before = text(dir)
    const { connections, problems } = opened(dir)

    expect(problems.map((problem) => problem.code)).toEqual(['connections-kept'])
    expect(problems[0]?.summary).toMatch(/\b1 item\b/)
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1, everySite: false, items: [{ names: SITE, why: expect.stringMatching(/key this version does not know/) }] })
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(connections.marksUnknown(OTHER)).toBe(false)

    expect(connections.setAside()).toEqual({ ok: true, copy: 'connections.set-aside-1000.json', items: 1 })

    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe(before)
    expect(written(dir).records).toEqual([record(SITE, ETH, { switchedOff: ['sign'] }), record(OTHER)])
    expect(connections.unread()).toBeUndefined()
    expect(connections.marksUnknown(SITE)).toBe(false)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(opened(dir).connections.marksUnknown(SITE)).toBe(false)
  })

  it('names an integration as one of its site, and says no site is unknown beyond it', () => {
    const named = opened(filed([record(INTEGRATION, ETH, { paused: true })])).connections.unread()
    expect(named).toMatchObject({ everySite: false, items: [{ names: `an integration of ${SITE}` }] })
  })
})

describe('a member of the file this build does not know', () => {
  it('is listed as the file\'s own, counted in the report, makes every site unknown, and leaves with the copy', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['sign'] })], { paused: [SITE] })
    const before = text(dir)
    const { connections, problems } = opened(dir)

    expect(problems.map((problem) => problem.code)).toEqual(['connections-kept'])
    expect(problems[0]?.summary).toMatch(/\b1 item\b/)
    expect(problems[0]?.summary).toMatch(/No site is connected/)
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1, everySite: true, items: [{ names: 'the file itself', why: expect.stringMatching(/member this version does not know/) }] })
    for (const principal of [SITE, OTHER, INTEGRATION]) expect(connections.marksUnknown(principal)).toBe(true)

    expect(connections.setAside()).toEqual({ ok: true, copy: 'connections.set-aside-1000.json', items: 1 })

    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe(before)
    expect(written(dir)['paused']).toBeUndefined()
    expect(written(dir).records).toEqual([record(SITE, ETH, { switchedOff: ['sign'] })])
    for (const principal of [SITE, OTHER, INTEGRATION]) expect(connections.marksUnknown(principal)).toBe(false)
    expect(opened(dir).connections.unread()).toBeUndefined()
  })
})

describe('the copy a set-aside relies on', () => {
  const truncating: Copier = (from, to) => { writeFileSync(to, readFileSync(from).subarray(0, 12), { flag: 'wx' }) }

  it('is read back, and a copy that is not the file is taken away and nothing is written', () => {
    const dir = filed([rejected(SITE), record(OTHER, ETH, { switchedOff: ['sign'] })])
    const before = text(dir)
    const { connections, logged } = opened(dir, { copier: truncating })

    expect(connections.setAside()).toEqual({ ok: false, reason: 'copy-failed' })

    expect(copies(dir)).toEqual([])
    expect(text(dir)).toBe(before)
    expect(connections.unread()).toMatchObject({ count: 1 })
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(logged.join('\n')).toMatch(/not the file/)
  })

  it('leaves no partial copy of its own when the copy stops half-way, and never takes away a copy that already stands', () => {
    const dir = filed([rejected(SITE)])
    const failing: Copier = (from, to) => {
      writeFileSync(to, readFileSync(from).subarray(0, 4), { flag: 'wx' })
      throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' })
    }
    expect(opened(dir, { copier: failing }).connections.setAside()).toEqual({ ok: false, reason: 'copy-failed' })
    expect(copies(dir)).toEqual([])

    writeFileSync(join(dir, 'connections.set-aside-1000.json'), 'an earlier copy')
    expect(opened(dir).connections.setAside()).toEqual({ ok: false, reason: 'copy-failed' })
    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe('an earlier copy')
  })
})

describe('a switch-off a kept item holds that this build can read', () => {
  it('is added to the record of the same caller and code before the item leaves', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['addresses'] }), record(SITE, ETH, { switchedOff: ['sign'] })])
    const { connections } = opened(dir)
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(connections.isSwitchedOff(SITE, ETH, 'addresses')).toBe(false)

    expect(connections.setAside()).toMatchObject({ ok: true, items: 1 })

    expect(written(dir).records).toEqual([record(SITE, ETH, { switchedOff: ['sign', 'addresses'] })])
    expect(connections.isSwitchedOff(SITE, ETH, 'addresses')).toBe(true)
    expect(opened(dir).connections.isSwitchedOff(SITE, ETH, 'addresses')).toBe(true)
  })

  it('becomes a record of its own when it was kept for lying past the most the file holds, in place of the oldest one that carries no switch-off', () => {
    const minimal = (n: number, rest = ''): string => `{"principal":"https://s${String(n)}.io","code":"ETH_0_1","connectedAt":1,"how":"asked"${rest}}`
    const dir = filed([])
    writeFileSync(join(dir, CONNECTIONS_FILE), `{"version":1,"records":[${[minimal(0, ',"switchedOff":["sign"]'), ...Array.from({ length: 100_001 }, (_, n) => minimal(n + 1))].join(',')}]}`)
    const { connections } = opened(dir)
    expect(connections.get('https://s0.io', ETH)).toBeUndefined()
    expect(connections.isSwitchedOff('https://s0.io', ETH, 'sign')).toBe(false)

    expect(connections.setAside()).toMatchObject({ ok: true, items: 2 })

    expect(connections.list().length).toBeLessThanOrEqual(100_000)
    expect(connections.isSwitchedOff('https://s0.io', ETH, 'sign')).toBe(true)
    expect(connections.get('https://s2.io', ETH)).toBeUndefined()
    expect(statSync(join(dir, CONNECTIONS_FILE)).size).toBeLessThanOrEqual(8 * 1024 * 1024)
    expect(opened(dir).connections.isSwitchedOff('https://s0.io', ETH, 'sign')).toBe(true)
  }, 90_000)
})

describe('a switch-on made in this run', () => {
  it('is not undone by the switch-off a kept readable item holds: a set-aside adds back only the marks the person did not switch on', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['addresses', 'sign'] }), record(SITE, ETH, { switchedOff: ['sign'] })])
    const { connections } = opened(dir)
    connections.switchOn(SITE, ETH, 'sign')
    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)

    expect(connections.setAside()).toMatchObject({ ok: true, items: 1 })

    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)
    expect(connections.isSwitchedOff(SITE, ETH, 'addresses')).toBe(true)
    expect(written(dir).records).toEqual([record(SITE, ETH, { switchedOff: ['addresses'] })])
    expect(opened(dir).connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(false)
  })

  it('does not stop a mark the person made again afterwards, and a switch-on of another caller leaves the kept marks of this one', () => {
    const dir = filed([record(SITE, ETH, { switchedOff: ['sign'] }), record(SITE, ETH, { switchedOff: ['sign'] }), record(OTHER, ETH, { switchedOff: ['sign'] }), record(OTHER, ETH, { switchedOff: ['sign'] })])
    const { connections } = opened(dir)
    connections.switchOn(SITE, ETH, 'sign')
    connections.switchOff(SITE, ETH, 'sign')

    expect(connections.setAside()).toMatchObject({ ok: true, items: 2 })

    expect(connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(connections.isSwitchedOff(OTHER, ETH, 'sign')).toBe(true)
  })
})

describe('the switch-off written beside an item this build cannot read', () => {
  it('is kept whichever of the two records of the caller and code a build that can read the item reads: the site\'s marks stay unknown and a set-aside adds the switch-off to the one read', () => {
    // A connect of another site after the switch-off moves that site's record to the end of the readable ones, and the item is placed after it, so the item can end up last.
    const dir = filed([record(OTHER), rejected(SITE)])
    const { connections } = opened(dir)
    connections.switchOff(SITE, ETH, 'sign')
    connections.connected(OTHER, [ETH], 'asked')
    const later = filed(JSON.parse(text(dir).replace('"trusted"', '"asked"')).records as unknown[])
    expect(written(later).records.filter((each) => each['principal'] === SITE && each['code'] === ETH)).toHaveLength(2)

    const reader = opened(later).connections
    expect(reader.marksUnknown(SITE)).toBe(true)
    expect(reader.marksUnknown(OTHER)).toBe(false)
    expect(reader.setAside()).toMatchObject({ ok: true, items: 1 })

    expect(reader.marksUnknown(SITE)).toBe(false)
    expect(reader.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
    expect(opened(later).connections.isSwitchedOff(SITE, ETH, 'sign')).toBe(true)
  })
})

describe('a change that could not be written', () => {
  it('is told once to a report and on the wallet page, and the telling goes when a write succeeds again', () => {
    const dir = filed([record(OTHER, ETH, { switchedOff: ['sign'] })])
    const { connections, problems } = opened(dir, { maxFileBytes: text(dir).length + 1 })

    connections.switchOff(THIRD, ETH, 'sign')
    connections.switchOff(THIRD, ETH, 'addresses')

    expect(problems.map((problem) => problem.code)).toEqual(['connections-unsaved'])
    expect(problems[0]?.summary).toBe(CONNECTIONS_UNSAVED_WORDS)
    expect(CONNECTIONS_UNSAVED_WORDS.length).toBeLessThanOrEqual(200)
    expect(CONNECTIONS_UNSAVED_WORDS).toContain('Wallet > Connections')
    expect(connections.isSwitchedOff(THIRD, ETH, 'sign')).toBe(true)
    expect(connections.unread()).toMatchObject({ kind: 'unsaved', count: 0, items: [], words: expect.stringMatching(/could not save a change/) })
    expect(connections.setAside()).toEqual({ ok: false, reason: 'nothing' })

    connections.forget(THIRD)

    expect(connections.unread()).toBeUndefined()
  })

  it('is told with what the file keeps when it keeps something', () => {
    const dir = filed([rejected(SITE), record(OTHER, ETH, { switchedOff: ['sign'] })])
    const { connections } = opened(dir, { maxFileBytes: text(dir).length + 1 })
    connections.switchOff(THIRD, ETH, 'sign')
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1, words: expect.stringMatching(/1 item.*could not save a change/) })
  })
})

describe('a set-aside whose write is refused', () => {
  it('changes nothing and says no change was lost: the person changed nothing, and the kept items are still told', () => {
    const dir = filed([rejected(SITE), record(OTHER, ETH, { switchedOff: ['sign'] })])
    const before = text(dir)
    const { connections, problems } = opened(dir, { maxFileBytes: 10 })

    expect(connections.setAside()).toEqual({ ok: false, reason: 'not-saved' })

    expect(text(dir)).toBe(before)
    expect(problems.map((problem) => problem.code)).toEqual(['connections-kept'])
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1 })
    expect(connections.unread()?.words).not.toMatch(/could not save a change/)
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(connections.isSwitchedOff(OTHER, ETH, 'sign')).toBe(true)
  })

  it('leaves a file that was not read blocked, with its own telling and no word of a lost change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'connections-aside-'))
    dirs.push(dir)
    writeFileSync(join(dir, CONNECTIONS_FILE), '{')
    const { connections, problems } = opened(dir, { maxFileBytes: 10 })

    expect(connections.setAside()).toEqual({ ok: false, reason: 'not-saved' })

    expect(problems.map((problem) => problem.code)).toEqual(['connections-blocked'])
    expect(connections.unread()).toMatchObject({ kind: 'file' })
    expect(connections.unread()?.words).not.toMatch(/could not save a change/)
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')).toBe('{')
  })
})

describe('the words about a file that cannot be used', () => {
  it('say a site that a kept item may name is not connected on its own, and never the reverse', () => {
    for (const count of [1, 2, 10, 1_000_000]) {
      const some = connectionsKeptWords(count, false)
      expect(some, String(count)).toMatch(count === 1 ? /The site it may name is not connected on its own/ : /The sites they may name are not connected on their own/)
      expect(some, String(count)).not.toMatch(/(?<!not )(?:is|are) connected on (?:its|their) own/)
      expect(connectionsKeptWords(count, true), String(count)).toMatch(/\. No site is connected on its own,/)
    }
  })

  it('do not say that every site is asked: a site with a remembered connection is not', () => {
    const whole = mkdtempSync(join(tmpdir(), 'connections-aside-'))
    dirs.push(whole)
    writeFileSync(join(whole, CONNECTIONS_FILE), '{')
    const spoken = [
      CONNECTIONS_BLOCKED_WORDS,
      opened(whole).connections.unread()?.words ?? '',
      opened(filed([rejected(SITE)])).connections.unread()?.words ?? '',
      opened(filed([rejected(SITE), 7])).problems[0]?.summary ?? '',
      opened(filed([rejected(SITE)])).problems[0]?.summary ?? ''
    ]
    for (const words of spoken) {
      expect(words).not.toMatch(/asks? (again )?about every site/)
      expect(words).toMatch(/connects no site on its own|no site is connected on its own|the site it may name is not connected on its own/i)
    }
    expect(spoken[1]).toMatch(/already remembered stays/)
    expect(spoken[2]).toMatch(/already remembered stays/)
  })
})

describe('the copies kept beside the file', () => {
  it('are named, the ones a set-aside made and the one made when the file was found unusable, the last ten', () => {
    const dir = filed([rejected(SITE)])
    const { connections } = opened(dir)
    expect(connections.copies()).toEqual([])
    connections.setAside()
    expect(connections.copies()).toEqual(['connections.set-aside-1000.json'])

    const broken = mkdtempSync(join(tmpdir(), 'connections-aside-'))
    dirs.push(broken)
    writeFileSync(join(broken, CONNECTIONS_FILE), '{')
    expect(opened(broken).connections.copies()).toEqual([`${CONNECTIONS_FILE}.corrupt`])

    const many = filed([])
    for (let n = 1; n <= 12; n += 1) writeFileSync(join(many, `connections.set-aside-${String(n + 100)}.json`), '{}')
    writeFileSync(join(many, 'other.json'), '{}')
    expect(opened(many).connections.copies()).toHaveLength(10)
    expect(opened(many).connections.copies()).not.toContain('other.json')
    expect(createConnections({ triage: createTriageStore({ log: () => {} }) }).copies()).toEqual([])
  })

  it('are the last ten of each kind, in the order of their numbers and times: .corrupt-10 after .corrupt-2, and the corrupt copies stay listed beside ten set-aside ones', () => {
    const dir = filed([])
    const corrupt = [CONNECTIONS_FILE + '.corrupt', ...Array.from({ length: 11 }, (_, n) => `${CONNECTIONS_FILE}.corrupt-${String(n + 1)}`)]
    for (const name of corrupt) writeFileSync(join(dir, name), '{')
    const times = [999, 1_000, ...Array.from({ length: 11 }, (_, n) => 2_000 + n)]
    for (const time of times) writeFileSync(join(dir, `connections.set-aside-${String(time)}.json`), '{}')

    const listed = opened(dir).connections.copies()

    expect(listed).toEqual([
      ...Array.from({ length: 10 }, (_, n) => `${CONNECTIONS_FILE}.corrupt-${String(n + 2)}`),
      ...times.slice(-10).map((time) => `connections.set-aside-${String(time)}.json`)
    ])
  })

  it('lists the set-aside copies by their times, so one made at 999 comes before one made at 1000', () => {
    const dir = filed([])
    for (const name of ['connections.set-aside-1000.json', 'connections.set-aside-999.json', `${CONNECTIONS_FILE}.corrupt-10`, `${CONNECTIONS_FILE}.corrupt-2`, `${CONNECTIONS_FILE}.corrupt`]) writeFileSync(join(dir, name), '{')
    expect(opened(dir).connections.copies()).toEqual([`${CONNECTIONS_FILE}.corrupt`, `${CONNECTIONS_FILE}.corrupt-2`, `${CONNECTIONS_FILE}.corrupt-10`, 'connections.set-aside-999.json', 'connections.set-aside-1000.json'])
  })
})
