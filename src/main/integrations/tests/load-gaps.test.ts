import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveInList, setState } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { DEFAULT_LOAD_ORDER, loadSlotsOf } from '../../../protocols/resolution/load-order.js'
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
const CHECKED = SOURCES.slice(0, 6)
const SERVERS = SOURCES.slice(6)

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

describe('a record type no source gathers keeps its place in the load order', () => {
  it('has no stand-in for a record type a built-in source gathers: the contract a name\'s web3 record names', () => {
    const list = listOf(open(profile()))
    expect(list).toContain(ARW)
    expect(list).toContain(TORRENT)
    expect(list).toContain(loadEntryId('web3'))
    expect(list.filter((id) => id.includes('no-source-web3'))).toEqual([])
  })

  it('stays where the person put it after a save and a reload', () => {
    const dir = profile()
    const first = open(dir)
    place(first, ARW, 'arw', 2)
    place(first, TORRENT, 'magnet', 9)
    const expected = [...SOURCES.slice(0, 2), ARW, ...SOURCES.slice(2), TORRENT]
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
    place(made, ARW, 'arw', 2)
    expect(loadOrderOf(made.entries())).toEqual(DEFAULT_LOAD_ORDER)
    expect(shownOf(made)).toEqual([...SOURCES.slice(0, 2), ARW, ...SOURCES.slice(2, 6), TORRENT, ...SERVERS])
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
    place(made, ARW, 'arw', 2)
    expect(made.install(installed(MINE, 'arw', 'https://source.example')).ok).toBe(true)
    expect(shownOf(made)).toEqual([...SOURCES.slice(0, 2), MINE_ID, ...SOURCES.slice(2, 6), TORRENT, ...SERVERS])
    expect(shownOf(open(dir))).toEqual(shownOf(made))
    expect(loadOrderOf(made.entries()).map((row) => row.id)).toEqual([...DEFAULT_LOAD_ORDER.slice(0, 2).map((row) => row.id), MINE_ID, ...DEFAULT_LOAD_ORDER.slice(2).map((row) => row.id)])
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
    place(made, ARW, 'arw', 2)
    made.install(installed(MINE, 'arw', 'https://source.example'))
    expect(made.uninstall(MINE_ID).ok).toBe(true)
    const expected = [...SOURCES.slice(0, 2), ARW, ...SOURCES.slice(2, 6), TORRENT, ...SERVERS]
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
