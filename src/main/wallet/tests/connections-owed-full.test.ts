import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS_FILE, ConnectionsOwed, createConnections } from '../connections.js'
import { CONNECTIONS_OWED_FILE } from '../connections-owed.js'
import { createTriageStore } from '../triage-store.js'

// The most records a store holds is two here, so that a store at the most can be set up.
vi.mock('../../../wallet/address-groups.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../../wallet/address-groups.js')>(), MAX_CHOICES: 2 }))

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const ETH = 'ETH_0_1'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const record = (principal: string, connectedAt: number): Record<string, unknown> => ({ principal, code: ETH, connectedAt, how: 'asked', switchedOff: [] })
const open = (dir: string, at: number) => createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => at, log: () => {}, noteProblem: () => {} })

describe('a connection the store has no room to record, at a start that could not read the forgets written down', () => {
  it('still takes the time of the person\'s say on the record the caller has, so the forget read later does not take it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'connections-owed-full-'))
    dirs.push(dir)
    writeFileSync(join(dir, CONNECTIONS_FILE), '{"version":2,"records":[]}')
    expect(() => { open(dir, 100).forget(SITE) }).toThrow(ConnectionsOwed)
    writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [record(SITE, 50), record(OTHER, 50)] }))
    const list = readFileSync(join(dir, CONNECTIONS_OWED_FILE), 'utf8')
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), '{"version":2,"origins":[]}')

    const second = open(dir, 210)
    second.connected(SITE, [ETH, 'BTC_0_1'], 'asked')
    writeFileSync(join(dir, CONNECTIONS_OWED_FILE), list)
    const third = open(dir, 300)

    expect(third.get(SITE, ETH)).toMatchObject({ connectedAt: 210 })
    expect(third.get(OTHER, ETH)).toMatchObject({ connectedAt: 50 })
  })

  it('leaves a record alone when the forgets can be read, as a store at the most always did', () => {
    const dir = mkdtempSync(join(tmpdir(), 'connections-owed-full-'))
    dirs.push(dir)
    writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [record(SITE, 50), record(OTHER, 50)] }))

    const store = open(dir, 210)
    store.connected(SITE, [ETH, 'BTC_0_1'], 'asked')

    expect(store.get(SITE, ETH)).toMatchObject({ connectedAt: 50 })
  })
})
