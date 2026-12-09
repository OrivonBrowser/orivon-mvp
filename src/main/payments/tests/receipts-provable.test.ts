import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { receiptsProvableFrom } from '../receipts-provable.js'

const row = (change: Partial<IntegrationEntry> = {}): IntegrationEntry => ({ id: 'node#chain', type: 'network-node', key: 'ETH_NET_0_1', state: 'on', order: 0, ...change }) as IntegrationEntry
const health = (status: string) => ({ healthOf: () => ({ status }) as never })

describe('whether a payment\'s receipt may be read from a node that proves its answers', () => {
  it('holds while the row that answers the chain\'s code is on and working or still starting', () => {
    expect(receiptsProvableFrom([row()], health('working'))).toBe(true)
    expect(receiptsProvableFrom([row()], health('starting'))).toBe(true)
    expect(receiptsProvableFrom([row()], undefined)).toBe(true)
  })

  it('does not hold when no row answers the code, the row is off, or it is failing or needs something done', () => {
    expect(receiptsProvableFrom([], health('working'))).toBe(false)
    expect(receiptsProvableFrom([row({ state: 'off' })], health('working'))).toBe(false)
    expect(receiptsProvableFrom([row()], health('failing'))).toBe(false)
    expect(receiptsProvableFrom([row()], health('needs-setup'))).toBe(false)
  })

  it('reads the first row of the person\'s order that is on, as the rule stands for now: provisional, since no row declares that it proves its answers', () => {
    const first = row({ id: 'first#chain', order: 0 })
    const second = row({ id: 'second#chain', order: 1 })
    expect(receiptsProvableFrom([second, first], { healthOf: (entry) => ({ status: entry.id === 'first#chain' ? 'failing' : 'working' }) as never })).toBe(false)
  })
})
