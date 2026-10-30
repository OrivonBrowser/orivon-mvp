import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { BUILTIN_ROWS, DEFAULT_LOAD_ORDER, encodeLoadOrder, moveRow, setMode, withIpfsSource } from '../../../protocols/resolution/load-order.js'
import { applyLoadOrder, loadEntryId, loadOrderFacts, loadOrderOf, loadingSource, useIpfsSource, watchLoadOrder } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { installed, profile } from './support.js'

const MINE: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['arw'] }
const MINE_ID = 'https://source.example#mine'

function service (privateSession = false): IntegrationsService {
  const made = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  made.seedBuiltIns(loadingSource())
  return made
}

function withMine (): IntegrationsService {
  const made = service()
  expect(made.install(installed(MINE, 'arw', 'https://source.example')).ok).toBe(true)
  return made
}

const idsOf = (made: IntegrationsService): string[] => loadOrderOf(made.entries()).map((row) => row.id)

describe('the rows of the load order a profile starts with', () => {
  it('has one row for each source, in the recommended order and the modes it gives them', () => {
    expect(loadingSource().map((row) => row.id)).toEqual(BUILTIN_ROWS.map((row) => loadEntryId(row.id)))
    expect(loadOrderOf(service().entries())).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('keys each source by the record type it loads, in one list that counts over every type', () => {
    const entries = service().entries()
    expect(entriesOfType(entries, 'data-gathering').map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4, 5])
    expect(new Set(entries.map((entry) => entry.key)).size).toBeGreaterThan(1)
  })
})

describe('putting the table in a given order', () => {
  it('takes modes and places across record types', () => {
    const made = service()
    const wanted = setMode(moveRow(DEFAULT_LOAD_ORDER, 'https', 1), 'http', 'on')
    expect(made.change(applyLoadOrder(wanted)).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(wanted)
  })

  it('leaves a source it does not name, an installed one, in its place', () => {
    const made = withMine()
    expect(idsOf(made)).toEqual([...DEFAULT_LOAD_ORDER.map((row) => row.id), MINE_ID])
    expect(made.change(applyLoadOrder(moveRow(DEFAULT_LOAD_ORDER, 'http', 0))).ok).toBe(true)
    expect(idsOf(made)).toEqual(['http', 'owner', 'ipfs-node', 'swarm-node', 'ipfs-gateways', 'https', MINE_ID])
  })

  it('skips a row this registry does not hold, and a mode its row does not allow stops the whole edit', () => {
    const made = service()
    expect(made.change(applyLoadOrder([{ id: 'torrent', mode: 'on' }, { id: 'https', mode: 'off' }])).ok).toBe(true)
    expect(loadOrderOf(made.entries()).find((row) => row.id === 'https')?.mode).toBe('off')
    const refused = made.change(applyLoadOrder([{ id: 'owner', mode: 'ask' }]))
    expect(refused.ok).toBe(false)
    expect(loadOrderOf(made.entries()).find((row) => row.id === 'owner')?.mode).toBe('on')
  })

  it('moves the IPFS rows as the one-choice source means them, and nothing else', () => {
    const made = service()
    const reordered = moveRow(DEFAULT_LOAD_ORDER, 'https', 1)
    expect(made.change(applyLoadOrder(reordered)).ok).toBe(true)
    expect(made.change(useIpfsSource('gateways')).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(withIpfsSource(reordered, 'gateways'))
    expect(made.change(useIpfsSource('node')).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(withIpfsSource(reordered, 'node'))
  })
})

describe('what a surface summarises', () => {
  it('names each source in the order, installed ones with the name their declaration gives', () => {
    const facts = loadOrderFacts(withMine().entries())
    expect(facts.map((fact) => fact.id)).toEqual([...DEFAULT_LOAD_ORDER.map((row) => row.id), MINE_ID])
    expect(facts.at(-1)).toMatchObject({ name: 'Mine', mode: 'on' })
    expect(facts[0]).toMatchObject({ id: 'owner', mode: 'on' })
  })
})

describe('watching the load order', () => {
  it('calls back for a mode and for a place, and for no other change of the registry', () => {
    const made = service()
    const heard = vi.fn()
    watchLoadOrder(made, heard)
    made.change(applyLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(heard).toHaveBeenCalledTimes(1)
    made.change(applyLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(heard).toHaveBeenCalledTimes(1)
    made.change(applyLoadOrder(moveRow(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'), 'http', 0)))
    expect(heard).toHaveBeenCalledTimes(2)
    expect(made.install(installed(MINE, 'arw', 'https://source.example')).ok).toBe(true)
    expect(heard).toHaveBeenCalledTimes(3)
  })

  it('stops when it is told to', () => {
    const made = service()
    const heard = vi.fn()
    const stop = watchLoadOrder(made, heard)
    stop()
    made.change(applyLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(heard).not.toHaveBeenCalled()
    expect(encodeLoadOrder(loadOrderOf(made.entries()))).toContain('http:on')
  })
})

describe('a private window', () => {
  it('has the order the profile has, changes it for itself, and writes nothing', () => {
    const dir = profile()
    const normal = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
    normal.seedBuiltIns(loadingSource())
    normal.change(applyLoadOrder(moveRow(DEFAULT_LOAD_ORDER, 'https', 0)))
    const priv = createIntegrationsService({ userData: dir, privateSession: true, log: () => {} })
    priv.seedBuiltIns(loadingSource())
    expect(idsOf(priv)[0]).toBe('https')
    priv.change(applyLoadOrder(moveRow(loadOrderOf(priv.entries()), 'http', 0)))
    expect(idsOf(priv)[0]).toBe('http')
    expect(idsOf(normal)[0]).toBe('https')
    const again = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
    again.seedBuiltIns(loadingSource())
    expect(idsOf(again)[0]).toBe('https')
  })
})
