import { describe, expect, it } from 'vitest'
import { GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { InstalledRows, LoadRow } from '../../resolution/load-order.js'
import { codeOrderOf } from '../code-order.js'

const MIRROR = 'https://source.example#mirror'
const BEE = 'https://source.example#bee'
const BEE_NODE = 'https://swarm.example#node'
/** The rows installed integrations brought: the package's node row says it reads a program on this computer, its gateways row and the other integrations' rows read servers. */
const installed: InstalledRows = {
  [NODE_ROW_ID]: { type: 'ipfs', name: "Orivon's IPFS node", reachesNode: true },
  [GATEWAYS_ROW_ID]: { type: 'ipfs', name: 'Public gateways' },
  [MIRROR]: { type: 'ipfs', name: 'Example mirror' },
  [BEE]: { type: 'bzz', name: 'Example Bee' },
  [BEE_NODE]: { type: 'bzz', name: 'Example node', reachesNode: true }
}
const order = (node: LoadRow['mode'], gateways: LoadRow['mode']): readonly LoadRow[] => [
  { id: 'owner', mode: 'on' }, { id: NODE_ROW_ID, mode: node }, { id: GATEWAYS_ROW_ID, mode: gateways }, { id: MIRROR, mode: 'on' }, { id: BEE, mode: 'on' }, { id: 'https', mode: 'on' }
]
const modes = (rows: readonly LoadRow[]): Record<string, string> => Object.fromEntries(rows.map((row) => [row.id, row.mode]))

describe('the order a principal\'s code reads in', () => {
  it('turns the gateways and every other IPFS source Off only while a row that reads a node on this computer is On, wherever it is placed', () => {
    for (const gateways of ['on', 'ask'] as const) {
      const code = modes(codeOrderOf(order('on', gateways), installed))
      expect(code[NODE_ROW_ID]).toBe('on')
      expect(code[GATEWAYS_ROW_ID]).toBe('off')
      expect(code[MIRROR]).toBe('off')
    }
    const moved = [...order('on', 'on')].reverse()
    expect(modes(codeOrderOf(moved, installed))[GATEWAYS_ROW_ID]).toBe('off')
  })

  it('leaves the order as the person set it when the node row is not On: gateways chosen, or the node left to ask', () => {
    for (const node of ['off', 'ask'] as const) {
      const chosen = order(node, 'on')
      const code = codeOrderOf(chosen, installed)
      expect(modes(code)[GATEWAYS_ROW_ID]).toBe('on')
      expect(modes(code)[MIRROR]).toBe('on')
    }
  })

  it('turns a Swarm source that reads servers Off whichever way IPFS is read, and leaves one that reads a node on this computer as it is', () => {
    expect(modes(codeOrderOf(order('on', 'on'), installed))[BEE]).toBe('off')
    expect(modes(codeOrderOf(order('off', 'on'), installed))[BEE]).toBe('off')
    const withNode: readonly LoadRow[] = [...order('off', 'on'), { id: BEE_NODE, mode: 'on' }]
    expect(modes(codeOrderOf(withNode, installed))[BEE_NODE]).toBe('on')
  })

  it('keeps the order and every other row as it is', () => {
    const rows = order('on', 'on')
    const code = codeOrderOf(rows, installed)
    expect(code.map((row) => row.id)).toEqual(rows.map((row) => row.id))
    expect(modes(code)['https']).toBe('on')
    expect(modes(code)['owner']).toBe('on')
  })

  it('does not take a row for an installed one that no protocol brought, and reads no row by its id', () => {
    const rows = order('on', 'on')
    expect(codeOrderOf(rows)).toBe(rows)
    expect(codeOrderOf(rows, { [NODE_ROW_ID]: installed[NODE_ROW_ID]! })).toBe(rows)
    // The same ids with the reach said the other way round: the row that says it reads a node is the node, whatever it is called.
    const swapped: InstalledRows = { [NODE_ROW_ID]: { type: 'ipfs', name: 'x' }, [GATEWAYS_ROW_ID]: { type: 'ipfs', name: 'y', reachesNode: true } }
    expect(modes(codeOrderOf(rows, swapped))[GATEWAYS_ROW_ID]).toBe('on')
    expect(modes(codeOrderOf(rows, swapped))[NODE_ROW_ID]).toBe('off')
  })
})
