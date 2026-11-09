import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS_FILE, createConnections } from '../connections.js'
import type { ConnectionsProblem } from '../connections.js'
import { CONNECTIONS_FULL_WORDS } from '../connections-words.js'
import { createTriageStore } from '../triage-store.js'

vi.mock('../../../wallet/address-groups.js', async (original) => ({ ...await original<typeof import('../../../wallet/address-groups.js')>(), MAX_CHOICES: 3 }))

const ETH = 'ETH_0_1'
const site = (n: number): string => `https://s${String(n)}.example`
const record = (principal: string, switchedOff: readonly string[] = []): Record<string, unknown> => ({ principal, code: ETH, connectedAt: 1, how: 'asked', switchedOff })
const groups = Array.from({ length: 32 }, (_, n) => `group-${String(n)}`)

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function opened (records: readonly unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'connections-full-'))
  dirs.push(dir)
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records }))
  const problems: ConnectionsProblem[] = []
  let changes = 0
  const connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: () => {}, noteProblem: (problem) => { problems.push(problem) } })
  connections.onChange(() => { changes += 1 })
  return { connections, problems, changes: () => changes }
}

describe('a switch-off the file has no room for', () => {
  it('is told to the person and the report once, in words that name no site, when the file holds the most records', () => {
    const { connections, problems, changes } = opened([record(site(1)), record(site(2)), record(site(3))])
    expect(connections.unread()).toBeUndefined()

    connections.switchOff(site(4), ETH, 'sign')
    connections.switchOff(site(5), ETH, 'sign')

    expect(connections.isSwitchedOff(site(4), ETH, 'sign')).toBe(false)
    expect(problems).toEqual([{ summary: CONNECTIONS_FULL_WORDS, code: 'connections-full', detail: expect.any(String) }])
    expect(CONNECTIONS_FULL_WORDS.length).toBeLessThanOrEqual(200)
    expect(CONNECTIONS_FULL_WORDS).toContain('Wallet > Connections')
    expect(CONNECTIONS_FULL_WORDS).not.toContain(site(4))
    expect(connections.unread()).toMatchObject({ kind: 'unsaved', count: 0, items: [], words: expect.stringMatching(/could not remember a switch-off.*may connect again/) })
    expect(changes()).toBe(1)
  })

  it('is told when the record of the caller already holds the most switched-off groups, and a group already off is not told', () => {
    const { connections, problems } = opened([record(site(1), groups)])

    connections.switchOff(site(1), ETH, 'group-0')
    expect(problems).toEqual([])
    expect(connections.unread()).toBeUndefined()

    connections.switchOff(site(1), ETH, 'sign')

    expect(connections.isSwitchedOff(site(1), ETH, 'sign')).toBe(false)
    expect(problems.map((problem) => problem.code)).toEqual(['connections-full'])
    expect(connections.unread()?.kind).toBe('unsaved')
  })

  it('is told with what else the file keeps, and a switch-off with room is not told', () => {
    const { connections, problems } = opened([record(site(1)), { ...record(site(2)), how: 'trusted' }])

    connections.switchOff(site(3), ETH, 'sign')

    expect(problems.map((problem) => problem.code)).toEqual(['connections-kept'])
    expect(connections.isSwitchedOff(site(3), ETH, 'sign')).toBe(true)
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1 })
    expect(connections.unread()?.words).not.toMatch(/could not remember/)

    connections.switchOff(site(4), ETH, 'sign')
    expect(connections.unread()?.words).not.toMatch(/could not remember/)

    connections.switchOff(site(5), ETH, 'sign')

    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1, words: expect.stringMatching(/could not remember a switch-off/) })
  })
})

describe('the last say of a person on a group', () => {
  // The oldest record lies past the most the file holds, so it is kept beside the ones read, with its switch-off.
  const kept = (): Array<Record<string, unknown>> => [record(site(1), ['sign']), record(site(2)), record(site(3)), record(site(4))]

  it('stands over a switch-on made before it when the switch-off could not be remembered: a set-aside keeps the group off', () => {
    const { connections } = opened(kept())
    expect(connections.isSwitchedOff(site(1), ETH, 'sign')).toBe(false)
    expect(connections.unread()).toMatchObject({ kind: 'records', count: 1 })

    connections.switchOn(site(1), ETH, 'sign')
    connections.switchOff(site(1), ETH, 'sign')
    expect(connections.unread()?.words).toMatch(/could not remember a switch-off/)

    expect(connections.setAside()).toMatchObject({ ok: true, items: 1 })

    expect(connections.isSwitchedOff(site(1), ETH, 'sign')).toBe(true)
  })

  it('is the switch-on again when the person switches the group on after the switch-off that could not be remembered', () => {
    const { connections } = opened(kept())

    connections.switchOn(site(1), ETH, 'sign')
    connections.switchOff(site(1), ETH, 'sign')
    connections.switchOn(site(1), ETH, 'sign')

    expect(connections.setAside()).toMatchObject({ ok: true, items: 1 })
    expect(connections.isSwitchedOff(site(1), ETH, 'sign')).toBe(false)
  })
})
