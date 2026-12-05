import { describe, expect, it } from 'vitest'
import { loadOrderRowsOf } from '../../shared/load-order-model.js'
import { healthOf, loadersOf } from '../views/loading.js'
import { loadSources } from '../model.js'
import type { IntegrationRow, Snapshot } from '../types.js'

const row = (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow => ({
  id: `builtin:load-${id}`, key, type: 'data-gathering', name: id, builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra
})

describe('how a source\'s health reads on its step', () => {
  it('uses the words of the other lists, and the tone of their dot', () => {
    expect(healthOf(row('a', 'ipfs', 0))).toEqual({ words: 'Working', tone: 'ok' })
    expect(healthOf(row('a', 'ipfs', 0, { health: { status: 'off' } }))).toEqual({ words: 'Off', tone: 'idle' })
    expect(healthOf(row('a', 'ipfs', 0, { health: { status: 'failing', reason: 'no peers' } }))).toEqual({ words: 'Failing: no peers', tone: 'danger' })
    expect(healthOf(row('a', 'ipfs', 0, { health: { status: 'needs-setup' } }))).toEqual({ words: 'Needs setup', tone: 'warn' })
  })

  it('says why Orivon turned a source off, with no tone', () => {
    expect(healthOf(row('a', 'ipfs', 0, { turnedOff: 'revoked' }))).toEqual({ words: 'Turned off by Orivon: revoked', tone: 'idle' })
  })
})

describe('the loaders the path walks', () => {
  /** The IPFS package's node row, an installed row named by the source its declaration words for it. */
  const PACKAGE_NODE = 'https://ipfs.orivon.eth#ipfs@ipfs.node'
  const snapshot: Snapshot = {
    rows: [row('owner', 'contenthash', 0), row('swarm-node', 'bzz', 1, { state: 'off' }), row('node', 'ipfs', 2, { id: PACKAGE_NODE, icon: 'ipfs', builtIn: false, name: "Orivon's IPFS node" })],
    groups: [],
    gaps: [{ id: 'gap:arw', key: 'arw', order: 3 }]
  }

  it('are the sources in the person\'s order, by the names their steps show, without the owner\'s default and the places no source holds', () => {
    const rows = loadOrderRowsOf(loadSources(snapshot), healthOf)
    expect(rows.map((each) => each.id)).toEqual(['owner', 'swarm-node', PACKAGE_NODE, 'gap:arw'])
    expect(loadersOf(rows)).toEqual([
      { name: "Orivon's Swarm node", mode: 'off' },
      { name: "Orivon's IPFS node", mode: 'on', icon: 'ipfs' }
    ])
  })
})
