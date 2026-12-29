import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { nodeWordOf } from '../node-word.js'

const CODE = 'CODE_NET_0_1'

function row (id: string, order: number, over: Partial<IntegrationEntry> = {}): IntegrationEntry {
  return { id, type: 'network-node', key: CODE, state: 'on', order, ...over } as IntegrationEntry
}

const healthOf = (status: Record<string, string>) => ({ healthOf: (entry: IntegrationEntry) => ({ status: status[entry.id] ?? 'working' }) as never })

describe('how the node a code reads through is doing', () => {
  it('is off when no row is on for the code, and for a row of another code or type', () => {
    expect(nodeWordOf(CODE, [], healthOf({}))).toBe('off')
    expect(nodeWordOf(CODE, [row('a', 0, { state: 'off' }), row('b', 1, { key: 'OTHER_NET_0_1' }), row('c', 2, { type: 'tunnel' as never })], healthOf({}))).toBe('off')
  })

  it('says what the first row that is on says: starting while it starts, off when it needs setup or fails, on when it works', () => {
    const rows = [row('late', 5), row('first', 1)]
    expect(nodeWordOf(CODE, rows, healthOf({ first: 'starting' }))).toBe('starting')
    expect(nodeWordOf(CODE, rows, healthOf({ first: 'needs-setup' }))).toBe('off')
    expect(nodeWordOf(CODE, rows, healthOf({ first: 'failing' }))).toBe('off')
    expect(nodeWordOf(CODE, rows, healthOf({ first: 'working', late: 'failing' }))).toBe('on')
  })

  it('reads a row that is on as on when no health is there to ask', () => {
    expect(nodeWordOf(CODE, [row('a', 0)], undefined)).toBe('on')
  })
})
