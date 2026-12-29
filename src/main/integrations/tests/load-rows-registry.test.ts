// The rows an installed declaration brings to the load order, through what keeps them: the registry file's codec and the service that installs, updates and removes
// an integration. A row is read back from the file under the id its declaration names, in the place and mode the person left it, and goes with the integration.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveInList, setState, updateDeclaration } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../../../packages/web3/integration/declaration.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { encodeLoadOrder, isRowId, loadSlotsOf, parseLoadOrder } from '../../../protocols/resolution/load-order.js'
import { loadOrderOf } from '../builtins/loading.js'
import { installedEntryOf, parseInstalledEntries, serializeInstalled } from '../entry-codec.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { seedBuiltins } from '../seed-builtins.js'
import { DEFAULT_WITH_IPFS } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { installIpfsPacket, IPFS_GATEWAYS_ROW, IPFS_NODE_ROW } from './ipfs-packet.test-helpers.js'
import { ORIGIN, installed, profile, seeded } from './support.js'

const reader = (rows: readonly Record<string, unknown>[], id = 'reader'): Integration => ({ type: 'protocol', id, name: 'Reader', schemes: ['web3'], loadRows: rows }) as unknown as Integration
const ROW = { record: 'web3', place: 'late', source: 'Sites on Ethereum', note: 'not checked' }
const SECOND = { record: 'web3', id: 'second', place: 'late', mode: 'ask', source: 'More sites', note: 'not checked' }
const BASE = `${ORIGIN}#reader`
const ROW_ID = `${BASE}@web3`

/** What installing the declaration writes: the row of its scheme, then one for each row it declares. */
const rowsOf = (declaration: Integration): NewInstalled[] => [
  installed(declaration, 'web3'),
  ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, ORIGIN, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
]

/** A profile after its first start, which adds the IPFS package; a profile that already holds it keeps what it has. */
function open (userData: string): IntegrationsService {
  const made = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  seedBuiltins(made, { modules: OFFICIAL_MODULES })
  if (!made.entries().some((entry) => entry.id === IPFS_NODE_ROW)) installIpfsPacket(made)
  return made
}
const install = (made: IntegrationsService, declaration: Integration): void => {
  for (const input of rowsOf(declaration)) expect(made.install(input).ok).toBe(true)
}
const shownOf = (made: IntegrationsService): string[] => loadSlotsOf(made.entries()).map((slot) => slot.source.id.replace('builtin:load-', '').replace('builtin:no-source-', 'gap:'))
/** The entries the spec's own integrations stored: the IPFS package's are the profile's from its first start. */
const stored = (made: IntegrationsService): IntegrationEntry[] => made.entries().filter((entry) => !entry.builtIn && entry.origin === ORIGIN)

const FRESH = ['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, 'gap:arw', 'gap:magnet', 'https', 'http']
const WITH_ROW = ['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, ROW_ID, 'gap:arw', 'gap:magnet', 'https', 'http']

describe('the id of a row a declaration brings, as the registry file holds it', () => {
  const declaration = reader([ROW, SECOND])
  const entries = seeded(...rowsOf(declaration))

  it('reads back as the rows that were written: the protocol, its row, and a second row of the same type under its own id', () => {
    const rows = entries.filter((entry) => !entry.builtIn)
    expect(rows.map((row) => `${row.type}:${row.id}`)).toEqual([`protocol:${BASE}`, `data-gathering:${ROW_ID}`, `data-gathering:${ROW_ID}.second`])
    const read = parseInstalledEntries((JSON.parse(serializeInstalled(rows)) as { entries: unknown }).entries)
    expect(read.dropped).toBe(0)
    expect(read.entries).toEqual(rows)
  })

  it('takes the name of a row from what its declaration says of it, whatever the file says', () => {
    const second = entries.find((entry) => entry.id === `${ROW_ID}.second`) as IntegrationEntry
    expect(second.name).toBe('More sites')
    expect(installedEntryOf({ ...JSON.parse(JSON.stringify(second)) as object, name: 'Your bank' })?.name).toBe('More sites')
  })

  it('drops a row the pinned declaration does not bring, or brings under another type, or whose id is no id of the declaration', () => {
    const [, row] = entries.filter((entry) => !entry.builtIn)
    const item = JSON.parse(JSON.stringify(row)) as Record<string, unknown>
    expect(installedEntryOf(item)).not.toBeNull()
    expect(installedEntryOf({ ...item, id: `${ROW_ID}.ghost` })).toBeNull()
    expect(installedEntryOf({ ...item, id: `${BASE}@ipfs`, key: 'ipfs' })).toBeNull()
    expect(installedEntryOf({ ...item, id: `${ORIGIN}#other@web3` })).toBeNull()
    expect(installedEntryOf({ ...item, type: 'protocol' })).toBeNull()
    expect(installedEntryOf({ ...item, key: 'ipfs' })).toBeNull()
    expect(installedEntryOf({ ...item, state: 'idle' })).toBeNull()
  })

  it('is a row id of the order text, which spells it and reads it back', () => {
    expect(isRowId(ROW_ID)).toBe(true)
    expect(isRowId(`${ROW_ID}.second`)).toBe(true)
    for (const bad of [`${ROW_ID}.`, `${ROW_ID}.Second`, `${ROW_ID}.-x`, `${ROW_ID}.a.b`]) expect(isRowId(bad), bad).toBe(false)
    const text = `${encodeLoadOrder(DEFAULT_WITH_IPFS.slice(0, 3))} ${ROW_ID}:on ${ROW_ID}.second:ask ${encodeLoadOrder(DEFAULT_WITH_IPFS.slice(3))}`
    const rows = parseLoadOrder(text)
    expect(rows?.map((row) => row.id).slice(3, 5)).toEqual([ROW_ID, `${ROW_ID}.second`])
    expect(encodeLoadOrder(rows ?? [])).toBe(text)
  })
})

describe('the declaration of an integration installed in a profile', () => {
  it('brings its row after the sources tried first, in the mode it declares, and keeps it across a restart', () => {
    const dir = profile()
    const made = open(dir)
    expect(shownOf(made)).toEqual(FRESH)
    install(made, reader([ROW]))
    expect(shownOf(made)).toEqual(WITH_ROW)
    expect(loadOrderOf(made.entries()).find((row) => row.id === ROW_ID)).toEqual({ id: ROW_ID, mode: 'on' })
    expect(shownOf(open(dir))).toEqual(WITH_ROW)
  })

  it('starts each row in the mode it declares, a second row of one type after the first', () => {
    const made = open(profile())
    install(made, reader([ROW, SECOND]))
    expect(loadOrderOf(made.entries()).filter((row) => row.id.startsWith(ROW_ID))).toEqual([{ id: ROW_ID, mode: 'on' }, { id: `${ROW_ID}.second`, mode: 'ask' }])
    expect(shownOf(made).slice(3, 5)).toEqual([ROW_ID, `${ROW_ID}.second`])
  })

  it('keeps the place and the mode the person gave the row, across a restart and an update that still brings it', () => {
    const dir = profile()
    const made = open(dir)
    install(made, reader([ROW]))
    expect(made.change((rows) => moveInList(rows, { id: ROW_ID, key: 'web3' }, 1)).ok).toBe(true)
    expect(made.change((rows) => setState(rows, { id: ROW_ID, key: 'web3' }, 'off')).ok).toBe(true)
    const kept = loadOrderOf(made.entries())
    expect(kept.slice(0, 3).map((row) => row.id)).toEqual(['owner', ROW_ID, IPFS_NODE_ROW])
    expect(loadOrderOf(open(dir).entries())).toEqual(kept)
    const next = reader([{ ...ROW, source: 'Contracts on Ethereum' }])
    expect(made.change((rows) => updateDeclaration(rows, BASE, { origin: ORIGIN, declaration: next, declarationHash: declarationHashOf(next), installedAt: 9 })).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(kept)
    expect(loadOrderOf(open(dir).entries())).toEqual(kept)
    expect(entriesOfType(open(dir).entries(), 'data-gathering').find((row) => row.id === ROW_ID)).toMatchObject({ name: 'Contracts on Ethereum', state: 'off' })
  })

  it('loses a row an update stops declaring, and no other row moves', () => {
    const dir = profile()
    const made = open(dir)
    install(made, reader([ROW, SECOND]))
    const next = reader([ROW])
    expect(made.change((rows) => updateDeclaration(rows, BASE, { origin: ORIGIN, declaration: next, declarationHash: declarationHashOf(next), installedAt: 9 })).ok).toBe(true)
    expect(shownOf(made)).toEqual(WITH_ROW)
    expect(shownOf(open(dir))).toEqual(WITH_ROW)
  })

  it('goes with the integration when it is removed, and the order is the one a fresh profile has again', () => {
    const dir = profile()
    const made = open(dir)
    install(made, reader([ROW, SECOND]))
    expect(stored(made).map((entry) => entry.id)).toEqual([BASE, ROW_ID, `${ROW_ID}.second`])
    expect(made.uninstall(BASE).ok).toBe(true)
    expect(stored(made)).toEqual([])
    expect(shownOf(made)).toEqual(FRESH)
    expect(shownOf(open(dir))).toEqual(FRESH)
  })

  it('leaves the row of another integration where it was when one is removed', () => {
    const dir = profile()
    const made = open(dir)
    install(made, reader([ROW]))
    install(made, reader([{ ...ROW, source: 'Other sites' }], 'other'))
    const other = `${ORIGIN}#other@web3`
    expect(shownOf(made).slice(3, 5)).toEqual([ROW_ID, other])
    expect(made.uninstall(BASE).ok).toBe(true)
    expect(shownOf(made)).toEqual(['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, other, 'gap:arw', 'gap:magnet', 'https', 'http'])
    expect(shownOf(open(dir))).toEqual(shownOf(made))
  })
})

describe('the fresh order of a profile whose first start adds the packets the build carries', () => {
  it('has the row the web3:// integration declares after the public gateways, on, before the stand-ins and the web servers', () => {
    const made = open(profile())
    for (const input of [installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN), ...declaredRowsOf(WEB3_DECLARATION).map((facts) => installed(WEB3_DECLARATION, facts.record, WEB3_ORIGIN, { row: { record: facts.record } }))]) expect(made.install(input).ok).toBe(true)
    const web3 = `${WEB3_ORIGIN}#web3@web3`
    expect(shownOf(made)).toEqual(['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, web3, 'gap:arw', 'gap:magnet', 'https', 'http'])
    expect(loadOrderOf(made.entries())).toEqual([...DEFAULT_WITH_IPFS.slice(0, 3), { id: web3, mode: 'on' }, ...DEFAULT_WITH_IPFS.slice(3)])
  })
})
