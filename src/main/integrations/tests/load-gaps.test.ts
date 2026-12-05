import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveInList, setState } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { BUILTIN_ROWS, DEFAULT_LOAD_ORDER, loadSlotsOf } from '../../../protocols/resolution/load-order.js'
import { loadEntryId, loadOrderOf } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'

const ARW = 'builtin:no-source-arw'
const TORRENT = 'builtin:no-source-magnet'
const MINE: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['arw'] }
const MINE_ID = 'https://source.example#mine'
const SOURCES = DEFAULT_LOAD_ORDER.map((row) => loadEntryId(row.id))
/** Where the stand-ins stand on a new profile: right before the first row a server is trusted for (`loadingGapsSource`), so the rows before it are the checked ones and the rest the servers'. */
const FIRST_SERVER = DEFAULT_LOAD_ORDER.findIndex((row) => BUILTIN_ROWS.some((built) => built.id === row.id && (built.type === 'https' || built.type === 'http')))
const CHECKED = SOURCES.slice(0, FIRST_SERVER)
const SERVERS = SOURCES.slice(FIRST_SERVER)
/** The list with `arw` put right after the first row of the servers and the other stand-in left where it was: before the servers. */
const amongServers = (arw: string): string[] => [...CHECKED, TORRENT, SERVERS[0]!, arw, ...SERVERS.slice(1)]

function open (userData: string, privateSession = false): IntegrationsService {
  const made = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(made, { modules: OFFICIAL_MODULES })
  return made
}

/** Every place of the list the registry keeps for the sources of content, the stand-ins included. */
const listOf = (made: IntegrationsService): string[] => entriesOfType(made.entries(), 'data-gathering').map((entry) => entry.id)
const shownOf = (made: IntegrationsService): string[] => loadSlotsOf(made.entries()).map((slot) => slot.source.id)

interface StoredChoice { id: string, state: string }

/** Rewrites the choices the profile `dir` kept for its built-ins, as a file from another build or a hand would leave them. */
function editStored (dir: string, edit: (choices: StoredChoice[]) => StoredChoice[]): void {
  const file = join(dir, 'integrations', 'builtins.json')
  const stored = JSON.parse(readFileSync(file, 'utf8')) as { entries: StoredChoice[] }
  writeFileSync(file, JSON.stringify({ ...stored, entries: edit(stored.entries) }))
}

const place = (made: IntegrationsService, id: string, key: string, toIndex: number): void => {
  expect(made.change((entries) => moveInList(entries, { id, key }, toIndex)).ok).toBe(true)
}

/** Puts the row `id` right after the row `after`, whichever places the others hold. */
const placeAfter = (made: IntegrationsService, id: string, key: string, after: string): void => {
  place(made, id, key, listOf(made).filter((each) => each !== id).indexOf(after) + 1)
}

describe('a record type no source gathers keeps its place in the load order', () => {
  it('has no stand-in for a record type a declaration brings a row for, and no row of it, until that integration is installed: core holds no row of its own for it', () => {
    const list = listOf(open(profile()))
    expect(list).toContain(ARW)
    expect(list).toContain(TORRENT)
    expect(list.filter((id) => id.includes('web3'))).toEqual([])
  })

  it('stays where the person put it after a save and a reload', () => {
    const dir = profile()
    const first = open(dir)
    placeAfter(first, ARW, 'arw', SERVERS[0]!)
    place(first, TORRENT, 'magnet', 9)
    const expected = [...CHECKED, SERVERS[0]!, ARW, ...SERVERS.slice(1), TORRENT]
    expect(listOf(first)).toEqual(expected)
    expect(listOf(open(dir))).toEqual(expected)
  })

  it('is one place for each record type a built-in source does not gather, before the sources of a server on a new profile', () => {
    expect(listOf(open(profile()))).toEqual([...CHECKED, ARW, TORRENT, ...SERVERS])
  })

  it('is added after the rows of a stored order that held none, which nothing else moves', () => {
    const dir = profile()
    const before = open(dir)
    place(before, loadEntryId('https'), 'https', 0)
    const kept = listOf(before).filter((id) => id !== ARW && id !== TORRENT)
    editStored(dir, (choices) => choices.filter((choice) => choice.id !== ARW && choice.id !== TORRENT))
    expect(listOf(open(dir))).toEqual([...kept, ARW, TORRENT])
  })

  it('is never a source: the order the walk follows has no row for it, whatever the registry holds', () => {
    const made = open(profile())
    placeAfter(made, ARW, 'arw', SERVERS[0]!)
    expect(loadOrderOf(made.entries())).toEqual(DEFAULT_LOAD_ORDER)
    expect(shownOf(made)).toEqual(amongServers(ARW))
  })

  it('refuses to be switched on', () => {
    const made = open(profile())
    expect(made.change((entries) => setState(entries, { id: ARW, key: 'arw' }, 'on'))).toEqual({ ok: false, reason: 'not-switchable' })
    expect(made.entries().find((entry) => entry.id === ARW)?.state).toBe('off')
  })

  it('goes back to Off when a stored file says it is On', () => {
    const dir = profile()
    place(open(dir), ARW, 'arw', 6)
    editStored(dir, (choices) => choices.map((choice) => choice.id === ARW ? { ...choice, state: 'on' } : choice))
    expect(open(dir).entries().find((entry) => entry.id === ARW)?.state).toBe('off')
  })
})

describe('the first source installed for a record type takes the place of its row', () => {
  it('lands where the row was and the row steps aside', () => {
    const dir = profile()
    const made = open(dir)
    placeAfter(made, ARW, 'arw', SERVERS[0]!)
    expect(made.install(installed(MINE, 'arw', 'https://source.example')).ok).toBe(true)
    expect(shownOf(made)).toEqual(amongServers(MINE_ID))
    expect(shownOf(open(dir))).toEqual(shownOf(made))
    const after = FIRST_SERVER + 1
    expect(loadOrderOf(made.entries()).map((row) => row.id)).toEqual([...DEFAULT_LOAD_ORDER.slice(0, after).map((row) => row.id), MINE_ID, ...DEFAULT_LOAD_ORDER.slice(after).map((row) => row.id)])
  })

  it('keeps the place of a source of a type a built-in gathers across a restart', () => {
    const dir = profile()
    const made = open(dir)
    const mirror: Integration = { type: 'data-gathering', id: 'mirror', name: 'Mirror', records: ['ipfs'] }
    expect(made.install(installed(mirror, 'ipfs', 'https://mirror.example')).ok).toBe(true)
    expect(shownOf(open(dir))).toEqual(shownOf(made))
  })

  it('brings the row back where it stood when the last source of the type goes', () => {
    const dir = profile()
    const made = open(dir)
    placeAfter(made, ARW, 'arw', SERVERS[0]!)
    made.install(installed(MINE, 'arw', 'https://source.example'))
    expect(made.uninstall(MINE_ID).ok).toBe(true)
    const expected = amongServers(ARW)
    expect(shownOf(made)).toEqual(expected)
    expect(shownOf(open(dir))).toEqual(expected)
  })

  it('keeps a second source of the type after the first, with the row still out of sight', () => {
    const made = open(profile())
    const other: Integration = { type: 'data-gathering', id: 'other', name: 'Other', records: ['arw'] }
    made.install(installed(MINE, 'arw', 'https://source.example'))
    made.install(installed(other, 'arw', 'https://source.example'))
    expect(shownOf(made)).toEqual([...CHECKED, MINE_ID, 'https://source.example#other', TORRENT, ...SERVERS])
  })
})
