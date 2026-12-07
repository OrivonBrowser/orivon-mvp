import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { BUILTIN_ROWS, DEFAULT_LOAD_ORDER, encodeLoadOrder, moveRow, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { applyLoadOrder, endpointSourcesOf, gatherSourceFacts, gatherSourcesOf, installedRowsOf, loadEntryId, loadOrderFacts, loadOrderOf, isLoadableRow, loadingSource, unrevoked, useNodeCardSource, watchLoadOrder } from '../builtins/loading.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { installed, profile } from './support.js'
import { ipfsNodeRowUsed } from '../../verifier/host-config.js'
import { rowSourcesOf } from '../../verifier/scheme-claims.js'
import { ipfsNodeInUse } from '../../../renderer/pages/shared/load-order-model.js'
import { installIpfsPacket, IPFS_CARRIES as CARRIES, IPFS_GATEWAYS_ROW as GATEWAYS, IPFS_NODE_ROW as NODE } from './ipfs-packet.test-helpers.js'

const MINE: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['arw'] }
const MINE_ID = 'https://source.example#mine'

function service (privateSession = false): IntegrationsService {
  const made = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  made.seedBuiltIns(loadingSource())
  return made
}

/** The service with the IPFS package added, the way the build adds it. */
function withPackage (made: IntegrationsService = service()): IntegrationsService {
  installIpfsPacket(made)
  return made
}

function withMine (made: IntegrationsService = service()): IntegrationsService {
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
    const entries = withPackage().entries()
    expect(entriesOfType(entries, 'data-gathering').map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4])
    expect(new Set(entries.map((entry) => entry.key)).size).toBeGreaterThan(1)
  })

  it('has the IPFS package\'s two rows among them, the node early and the gateways late, in the modes its declaration gives', () => {
    // The rows stand where their declaration puts them: an early row joins the early part after the browser's own early row, and the earlier build's order, which held the node before it, is not kept.
    expect(loadOrderOf(withPackage().entries())).toEqual([{ id: 'owner', mode: 'on' }, { id: NODE, mode: 'on' }, { id: GATEWAYS, mode: 'ask' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }])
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
    const made = withMine(withPackage())
    // A source of a record type nothing built in gathers is tried after the sources of its own kind and before the site's server.
    expect(idsOf(made)).toEqual(['owner', NODE, GATEWAYS, MINE_ID, 'https', 'http'])
    const named = loadOrderOf(made.entries()).filter((row) => row.id !== MINE_ID)
    expect(made.change(applyLoadOrder(moveRow(named, 'http', 0))).ok).toBe(true)
    expect(idsOf(made)).toEqual(['http', 'owner', NODE, MINE_ID, GATEWAYS, 'https'])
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
    const made = withPackage()
    const reordered = moveRow(loadOrderOf(made.entries()), 'https', 1)
    const modes = (node: LoadRow['mode'], gateways: LoadRow['mode']): LoadRow[] => reordered.map((row) => row.id === NODE ? { id: NODE, mode: node } : row.id === GATEWAYS ? { id: GATEWAYS, mode: gateways } : row)
    expect(made.change(applyLoadOrder(reordered)).ok).toBe(true)
    expect(made.change(useNodeCardSource('ipfs', 'gateways', CARRIES)).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(modes('off', 'on'))
    expect(made.change(useNodeCardSource('ipfs', 'node', CARRIES)).ok).toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(modes('on', 'ask'))
    expect(made.change(useNodeCardSource('ipfs', 'gateways', [])).ok, 'no row took over, so there is no source to set').toBe(true)
    expect(loadOrderOf(made.entries())).toEqual(modes('on', 'ask'))
  })
})

describe('what a surface summarises', () => {
  it('names each source in the order, installed ones with the name their declaration gives', () => {
    const facts = loadOrderFacts(withMine(withPackage()).entries())
    expect(facts.map((fact) => fact.id)).toEqual(['owner', NODE, GATEWAYS, MINE_ID, 'https', 'http'])
    expect(facts.find((fact) => fact.id === MINE_ID)).toMatchObject({ name: 'Mine', mode: 'on' })
    expect(facts.find((fact) => fact.id === NODE)).toMatchObject({ name: "Orivon's IPFS node", mode: 'on' })
    expect(facts.find((fact) => fact.id === GATEWAYS)).toMatchObject({ name: 'Public gateways', mode: 'ask' })
    expect(facts[0]).toMatchObject({ id: 'owner', mode: 'on' })
    expect(facts[0]).not.toHaveProperty('reachesNode')
  })

  it('says which rows reach a node from their declarations alone, and the Settings page and the host agree on whether the node is in use', () => {
    const made = withPackage()
    const facts = (): ReturnType<typeof loadOrderFacts> => loadOrderFacts(made.entries(), made.revocationOf)
    expect(facts().filter((fact) => fact.reachesNode === true).map((fact) => fact.id)).toEqual([NODE])
    const hostSays = (): boolean => ipfsNodeRowUsed(loadOrderOf(made.entries()), rowSourcesOf(made))
    for (const mode of ['on', 'ask', 'off'] as const) {
      expect(made.change(applyLoadOrder(setMode(loadOrderOf(made.entries()), NODE, mode))).ok).toBe(true)
      expect(ipfsNodeInUse(facts()), `the node row ${mode}`).toBe(mode !== 'off')
      expect(hostSays(), `the node row ${mode}, as the host reads it`).toBe(mode !== 'off')
    }
    expect(ipfsNodeInUse(loadOrderFacts([])), 'no package, no node').toBe(false)
  })

  it('leaves the rows of a source Orivon has turned off out of what reaches a node', () => {
    const made = withPackage()
    expect(loadOrderFacts(made.entries(), () => 'turned off').some((fact) => fact.reachesNode === true)).toBe(false)
  })
})

const MIRROR: Integration = { type: 'data-gathering', id: 'mirror', name: 'Example mirror', records: ['ipfs'], endpoint: 'https://gateway.example' }
const BEE: Integration = { type: 'data-gathering', id: 'bee', name: 'Example Bee', records: ['bzz'], endpoint: 'https://bee.example' }
const MIRROR_ID = 'https://source.example#mirror'
const BEE_ID = 'https://source.example#bee'
const SWARM_ORIGIN = 'https://swarm.orivon.eth'
const SWARM_ROW_ID = `${SWARM_ORIGIN}#${SWARM_PROTOCOL_DECLARATION.id}@${SWARM_RECORD}`

/** The Swarm package's reader installed as the browser installs it: its scheme, then the one row it declares, which is the row that reads Swarm content. */
function installSwarmReader (made: IntegrationsService): void {
  const inputs = [installed(SWARM_PROTOCOL_DECLARATION, 'bzz', SWARM_ORIGIN), ...declaredRowsOf(SWARM_PROTOCOL_DECLARATION).map((facts) => installed(SWARM_PROTOCOL_DECLARATION, facts.record, SWARM_ORIGIN, { row: { record: facts.record } }))]
  for (const input of inputs) expect(made.install(input).ok).toBe(true)
}

describe('the sources that load by asking a server', () => {
  it('puts the row of an IPFS endpoint right below the last IPFS row, and a Swarm one after the Swarm node and the sources tried after the built-in ones', () => {
    const made = withPackage()
    installSwarmReader(made)
    expect(made.install(installed(MIRROR, 'ipfs', 'https://source.example')).ok).toBe(true)
    expect(made.install(installed(BEE, 'bzz', 'https://source.example')).ok).toBe(true)
    expect(idsOf(made)).toEqual(['owner', NODE, SWARM_ROW_ID, GATEWAYS, MIRROR_ID, BEE_ID, 'https', 'http'])
  })

  it('lists each endpoint of an IPFS declaration with the row it is, and nothing else: a Swarm server is read by no reader of this build', () => {
    const made = service()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    made.install(installed(BEE, 'bzz', 'https://source.example'))
    made.install(installed(MINE, 'arw', 'https://source.example'))
    expect(endpointSourcesOf(made.entries())).toEqual([
      { row: MIRROR_ID, record: 'ipfs', endpoint: 'https://gateway.example', name: 'Example mirror' }
    ])
  })

  it('lists no row of a Swarm server that is already installed, so no row shows that loads nothing', () => {
    const made = service()
    installSwarmReader(made)
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    made.install(installed(BEE, 'bzz', 'https://source.example'))
    const listed = Object.keys(installedRowsOf(made.entries()))
    expect(listed).toContain(MIRROR_ID)
    expect(listed).not.toContain(BEE_ID)
  })

  it('lists a source in any mode, so one set Off is in place when the person turns it On', () => {
    const made = service()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    expect(made.change(applyLoadOrder(setMode(loadOrderOf(made.entries()), MIRROR_ID, 'off'))).ok).toBe(true)
    expect(endpointSourcesOf(made.entries()).map((source) => source.row)).toEqual([MIRROR_ID])
  })

  it('leaves a revoked source out of the host and out of the rows a site may have chosen', () => {
    const made = withPackage()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    const revoked = (entry: { name: string }): string | undefined => entry.name === 'Example mirror' ? 'turned off' : undefined
    expect(isLoadableRow(made.entries(), () => undefined, MIRROR_ID)).toBe(true)
    expect(isLoadableRow(made.entries(), revoked, MIRROR_ID)).toBe(false)
    expect(endpointSourcesOf(unrevoked(made.entries(), revoked))).toEqual([])
    expect(isLoadableRow(made.entries(), revoked, GATEWAYS), 'the package\'s own rows stay').toBe(true)
  })

  it('lists none from the built-in rows, nor from a declaration that has no endpoint', () => {
    expect(endpointSourcesOf(service().entries())).toEqual([])
    expect(endpointSourcesOf(withMine().entries())).toEqual([])
  })

  it('names each installed row, for a surface that has only its id', () => {
    const made = service()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    made.install(installed(MINE, 'arw', 'https://source.example'))
    expect(installedRowsOf(made.entries())).toEqual({ [MIRROR_ID]: { type: 'ipfs', name: 'Example mirror', site: 'source.example' }, [MINE_ID]: { type: 'arw', name: 'Mine', site: 'source.example' } })
    expect(installedRowsOf(service().entries())).toEqual({})
  })

  it('says a row came with the build only when the build lists the origin its integration was added from, and never for one the person added', () => {
    const made = service()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    made.install(installed(MINE, 'arw', 'https://mine.example'))
    const rows = installedRowsOf(made.entries(), (origin) => origin === 'https://source.example')
    expect(rows[MIRROR_ID]).toMatchObject({ preinstalled: true })
    expect(Object.values(rows).filter((row) => row.preinstalled === true)).toHaveLength(1)
    expect(Object.values(installedRowsOf(made.entries())).some((row) => row.preinstalled === true)).toBe(false)
  })
})

const PAGE: Integration = { type: 'data-gathering', id: 'page', name: 'Page source', records: ['arw'], entry: 'source.html' }
const PAGE_ID = 'https://source.example#page'

describe('the sources that run as pages', () => {
  const withPage = (): IntegrationsService => {
    const made = service()
    expect(made.install(installed(PAGE, 'arw', 'https://source.example')).ok).toBe(true)
    return made
  }

  it('lists each declaration that runs as a page with the record type it loads, and nothing else', () => {
    const made = withPage()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    made.install(installed(MINE, 'arw', 'https://source.example'))
    expect(gatherSourcesOf(made.entries())).toEqual([{ row: PAGE_ID, record: 'arw', name: 'Page source' }])
    expect(gatherSourcesOf(service().entries())).toEqual([])
  })

  it('lists no page-run source for IPFS or Swarm, whose blocks the host checks itself and a page would only claim to have checked', () => {
    const made = withPage()
    made.install(installed({ type: 'data-gathering', id: 'page-ipfs', name: 'Page IPFS', records: ['ipfs'], entry: 'source.html' }, 'ipfs', 'https://source.example'))
    made.install(installed({ type: 'data-gathering', id: 'page-bee', name: 'Page Swarm', records: ['bzz'], entry: 'source.html' }, 'bzz', 'https://source.example'))
    expect(gatherSourcesOf(made.entries())).toEqual([{ row: PAGE_ID, record: 'arw', name: 'Page source' }])
  })

  it('lists a source in any mode, so one set Off is in place when the person turns it On', () => {
    const made = withPage()
    expect(made.change(applyLoadOrder(setMode(loadOrderOf(made.entries()), PAGE_ID, 'off'))).ok).toBe(true)
    expect(gatherSourcesOf(made.entries()).map((source) => source.row)).toEqual([PAGE_ID])
  })

  it('names the provider and the record type behind a row the host may call, for On and for Ask', () => {
    const made = withPage()
    const provider = integrationPrincipal('https://source.example', 'page') ?? ''
    expect(gatherSourceFacts(made.entries(), PAGE_ID)).toEqual({ provider, record: 'arw', state: 'on' })
    expect(made.change(applyLoadOrder(setMode(loadOrderOf(made.entries()), PAGE_ID, 'ask'))).ok).toBe(true)
    expect(gatherSourceFacts(made.entries(), PAGE_ID)).toEqual({ provider, record: 'arw', state: 'ask' })
  })

  it('names none for a row set Off, a row that loads by asking a server, a built-in row or a row nobody installed', () => {
    const made = withPage()
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    expect(made.change(applyLoadOrder(setMode(loadOrderOf(made.entries()), PAGE_ID, 'off'))).ok).toBe(true)
    expect(gatherSourceFacts(made.entries(), PAGE_ID)).toBeUndefined()
    expect(gatherSourceFacts(made.entries(), MIRROR_ID)).toBeUndefined()
    expect(gatherSourceFacts(made.entries(), 'swarm-node')).toBeUndefined()
    expect(gatherSourceFacts(made.entries(), 'https://nobody.example#none')).toBeUndefined()
  })

  it('calls back when one is added or removed', () => {
    const made = service()
    const heard = vi.fn()
    watchLoadOrder(made, heard)
    made.install(installed(PAGE, 'arw', 'https://source.example'))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(made.uninstall(PAGE_ID).ok).toBe(true)
    expect(heard).toHaveBeenCalledTimes(2)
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

  it('calls back when the handle of a row an integration declared changes, and when what an integration was granted moves it, which no change of the registry says', () => {
    const made = service()
    const heard = vi.fn()
    const listeners = new Set<() => void>()
    let handle = 'p1'
    watchLoadOrder({ entries: () => made.entries(), onChange: (listener) => made.onChange(listener), grants: { onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } } }, heard, () => [handle])
    for (const listener of listeners) listener()
    expect(heard).not.toHaveBeenCalled()
    handle = 'p2'
    for (const listener of listeners) listener()
    expect(heard).toHaveBeenCalledTimes(1)
    for (const listener of listeners) listener()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('calls back when a source that loads by asking a server is added or removed', () => {
    const made = service()
    const heard = vi.fn()
    watchLoadOrder(made, heard)
    made.install(installed(MIRROR, 'ipfs', 'https://source.example'))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(made.uninstall(MIRROR_ID).ok).toBe(true)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(endpointSourcesOf(made.entries())).toEqual([])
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
