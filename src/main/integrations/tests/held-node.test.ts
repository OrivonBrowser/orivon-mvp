// A node that stands Off because the row that reads through it is Off has a Health card that says where to turn the row on; a node the person switched Off with its row On does not.
import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { GATEWAYS_ROW, IPFS_DECLARATION, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../../../packages/ipfs/integration/declaration.js'
import { IPFS_NODE_DECLARATION } from '../../../packages/ipfs/node/declaration.js'
import { createBuiltinHealth } from '../builtin-health.js'
import { createOwnConditions } from '../own-conditions.js'
import type { HealthSources } from '../builtin-health.js'
import { HELD_OFF_WORDS, heldOffWords } from '../held-node.js'
import { installed, seeded } from './support.js'

const ORIGIN = 'https://reader.example'
const NODE_ROW_ID = loadRowEntryId(ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW)
const GATEWAYS_ROW_ID = loadRowEntryId(ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, GATEWAYS_ROW)
const NODE_ID = `${ORIGIN}#${IPFS_NODE_DECLARATION.id}`

const world = (): readonly IntegrationEntry[] => seeded(
  installed(IPFS_NODE_DECLARATION, 'IPFS_0_1', ORIGIN),
  installed(IPFS_DECLARATION, 'ipfs', ORIGIN),
  installed(IPFS_DECLARATION, IPFS_RECORD, ORIGIN, { row: { record: IPFS_RECORD, id: NODE_ROW } }),
  installed(IPFS_DECLARATION, IPFS_RECORD, ORIGIN, { row: { record: IPFS_RECORD, id: GATEWAYS_ROW } })
)

const off = (entries: readonly IntegrationEntry[], id: string, key: string): readonly IntegrationEntry[] => {
  const edit = setState(entries, { id, key }, 'off')
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.entries
}
const noRevocation = (): undefined => undefined
const node = (entries: readonly IntegrationEntry[]): IntegrationEntry => entries.find((entry) => entry.id === NODE_ID) as IntegrationEntry

describe('a node that stands Off for its reading row', () => {
  it('is named while the row that reads through it is Off, and not while the row is on', () => {
    const rowOn = off(world(), NODE_ID, 'IPFS_0_1')
    expect(heldOffWords(node(rowOn), rowOn, noRevocation)).toBeUndefined()
    const rowOff = off(rowOn, NODE_ROW_ID, IPFS_RECORD)
    expect(heldOffWords(node(rowOff), rowOff, noRevocation)).toBe(HELD_OFF_WORDS)
  })

  it('is not named for a node that is on, nor for a row that reads the network only', () => {
    const rowOff = off(world(), NODE_ROW_ID, IPFS_RECORD)
    expect(heldOffWords(node(rowOff), rowOff, noRevocation)).toBeUndefined()
    const gatewaysOff = off(off(world(), NODE_ID, 'IPFS_0_1'), GATEWAYS_ROW_ID, IPFS_RECORD)
    expect(heldOffWords(node(gatewaysOff), gatewaysOff, noRevocation)).toBeUndefined()
  })

  it('is not named for a node of another site, nor for a row that is not a node', () => {
    const rowOff = off(off(world(), NODE_ID, 'IPFS_0_1'), NODE_ROW_ID, IPFS_RECORD)
    const reader = rowOff.find((entry) => entry.id === `${ORIGIN}#${IPFS_DECLARATION_ID}`) as IntegrationEntry
    expect(heldOffWords({ ...node(rowOff), origin: 'https://other.example' }, rowOff, noRevocation)).toBeUndefined()
    expect(heldOffWords({ ...reader, state: 'off' }, rowOff, noRevocation)).toBeUndefined()
  })

  it('has a card on the Health view: needs setup, in the words that name the place to turn the row on', () => {
    const entries = off(off(world(), NODE_ID, 'IPFS_0_1'), NODE_ROW_ID, IPFS_RECORD)
    const sources = { entries: () => entries, revocationOf: noRevocation, ownConditions: createOwnConditions(), waitWordsOf: () => undefined, onChange: () => () => {} } as unknown as HealthSources
    const health = createBuiltinHealth(sources)
    expect(health.healthOf(node(entries))).toEqual({ status: 'needs-setup', reason: HELD_OFF_WORDS, heldOff: true })
    const back = off(world(), NODE_ID, 'IPFS_0_1')
    expect(createBuiltinHealth({ ...sources, entries: () => back }).healthOf(node(back))).toEqual({ status: 'off' })
  })
})
