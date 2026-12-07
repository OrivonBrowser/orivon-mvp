import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ListedSite } from '../listed.js'
import { parseRowsOff, switchOffNamed, testRowsOff } from '../rows-off.js'

const ORIGIN = 'https://helios.orivon.eth'
const site = (folder: string, address: string): ListedSite => ({ site: { address, folder, ids: ['x'], bundleHash: '', publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } }, read: undefined })
const packets = [site('helios', 'helios.orivon.eth'), site('nodes', 'nodes.orivon.eth')]
const row = (origin: string, key: string, type: IntegrationEntry['type'] = 'network-node'): IntegrationEntry => ({ id: `${origin}#x-${key}`, type, key, origin, builtIn: false, name: 'x', scope: BROWSER_SCOPE, state: 'on', order: 0, installedAt: 0 })

function service (rows: IntegrationEntry[]) {
  const switched: string[] = []
  return {
    switched,
    entries: () => rows,
    change: (edit: (entries: readonly IntegrationEntry[]) => ReturnType<typeof setState>) => {
      const made = edit(rows)
      if (made.ok) switched.push(...made.entries.filter((entry) => entry.state === 'off').map((entry) => entry.id))
      return made as never
    }
  }
}

describe('packet rows a test build adds off', () => {
  it('names nothing in a build without the developer grant', () => {
    expect([...testRowsOff({ ORIVON_TEST_ROWS_OFF: 'orivon.helios' })]).toEqual([])
    expect([...testRowsOff({ ORIVON_TEST_ROWS_OFF: 'orivon.helios/network-node' })]).toEqual([])
  })

  it('switches every row of a named packet this start added, and no other', () => {
    const rows = [row(ORIGIN, 'ETH_NET_0_1'), row(ORIGIN, 'SEPOLIA_NET_0_1'), row('https://nodes.orivon.eth', 'BTC_NET_0_1')]
    const s = service(rows)
    const switched = switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }, { origin: 'https://nodes.orivon.eth', outcome: 'installed' }], packets, s as never, parseRowsOff('orivon.helios'))
    expect(switched).toEqual([ORIGIN])
    expect(s.switched).toEqual([`${ORIGIN}#x-ETH_NET_0_1`, `${ORIGIN}#x-SEPOLIA_NET_0_1`])
  })

  it('leaves a packet the profile already held, so a row the person turned on stays on', () => {
    const s = service([row(ORIGIN, 'ETH_NET_0_1')])
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'present' }], packets, s as never, parseRowsOff('orivon.helios'))).toEqual([])
    expect(s.switched).toEqual([])
  })

  it('does nothing when no package is named', () => {
    const s = service([row(ORIGIN, 'ETH_NET_0_1')])
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }], packets, s as never, parseRowsOff(''))).toEqual([])
  })

  it('switches only the named type of a package, and leaves its reader and the rest on', () => {
    const rows = [row(ORIGIN, 'ETH_NET_0_1'), row(ORIGIN, 'READER_0_1', 'protocol'), row('https://nodes.orivon.eth', 'BTC_NET_0_1')]
    const s = service(rows)
    const switched = switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }, { origin: 'https://nodes.orivon.eth', outcome: 'installed' }], packets, s as never, parseRowsOff('orivon.helios/network-node'))
    expect(switched).toEqual([ORIGIN])
    expect(s.switched).toEqual([`${ORIGIN}#x-ETH_NET_0_1`])
  })

  it('switches nothing of a package that holds no row of the named type', () => {
    const s = service([row(ORIGIN, 'READER_0_1', 'protocol')])
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }], packets, s as never, parseRowsOff('orivon.helios/network-node'))).toEqual([])
    expect(s.switched).toEqual([])
  })

  it('switches the one load row of a type that a row id names, and no other row of the type', () => {
    const rows = [row(ORIGIN, 'ETH_NET_0_1'), { ...row(ORIGIN, 'chain', 'data-gathering'), id: `${ORIGIN}#reader@chain.node` }, { ...row(ORIGIN, 'chain', 'data-gathering'), id: `${ORIGIN}#reader@chain.public` }, { ...row(ORIGIN, 'chain', 'data-gathering'), id: `${ORIGIN}#reader@chain` }]
    const s = service(rows)
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }], packets, s as never, parseRowsOff('orivon.helios/network-node,orivon.helios/data-gathering:node'))).toEqual([ORIGIN])
    expect(s.switched).toEqual([`${ORIGIN}#x-ETH_NET_0_1`, `${ORIGIN}#reader@chain.node`])
  })

  it('switches the one declaration of a type that its id names, and leaves the package\'s other rows of that type on', () => {
    const declared = (id: string, key: string): IntegrationEntry => ({ ...row(ORIGIN, key), id: `${ORIGIN}#${id}`, declaration: { type: 'network-node', id } as never })
    const rows = [declared('own-node', 'ETH_NET_0_1'), declared('own-node', 'ETH_NET_0_2'), declared('reads-only', 'ETH_NET_0_1'), { ...row(ORIGIN, 'chain', 'data-gathering'), id: `${ORIGIN}#reader@chain.own-node`, declaration: { type: 'data-gathering', id: 'reader' } as never }]
    const s = service(rows)
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }], packets, s as never, parseRowsOff('orivon.helios/network-node:own-node'))).toEqual([ORIGIN])
    expect(s.switched).toEqual([`${ORIGIN}#own-node`, `${ORIGIN}#own-node`])
  })
})

describe('the names the seam reads', () => {
  it('reads a package whole, by row type, or by the load row of a type', () => {
    expect([...parseRowsOff('orivon.helios, orivon.ipfs/network-node')]).toEqual([['orivon.helios', undefined], ['orivon.ipfs', [{ type: 'network-node' }]]])
    expect([...parseRowsOff('orivon.ipfs/network-node,orivon.ipfs/data-gathering:node')]).toEqual([['orivon.ipfs', [{ type: 'network-node' }, { type: 'data-gathering', row: 'node' }]]])
    expect(parseRowsOff('').size).toBe(0)
    expect(parseRowsOff(' , /network-node').size).toBe(0)
  })

  it('never narrows a package named whole by a row named beside it', () => {
    expect([...parseRowsOff('orivon.ipfs,orivon.ipfs/network-node')]).toEqual([['orivon.ipfs', undefined]])
    expect([...parseRowsOff('orivon.ipfs/network-node,orivon.ipfs')]).toEqual([['orivon.ipfs', undefined]])
  })
})
