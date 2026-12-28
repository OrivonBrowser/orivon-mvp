import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createRowActions } from '../row-actions.js'
import { builtIn, seeded } from './support.js'

const entries = seeded(builtIn('alpha', 'network-node', 'BTC_NET_0_1'), builtIn('beta', 'network-node', 'ETH_NET_0_1')) as readonly IntegrationEntry[]
const ALPHA = 'builtin:alpha'
const list = (): readonly IntegrationEntry[] => entries

describe('the actions a service registers for the rows it runs', () => {
  it('offers an action for the row the registration matches, by the row\'s id, and for no other', async () => {
    const actions = createRowActions()
    let cleared = 0
    actions.register({ matches: (entry) => entry.id === ALPHA, clear: async () => { cleared += 1 } })
    const clears = actions.clears(list)
    expect(clears.has(ALPHA)).toBe(true)
    expect(clears.has('builtin:beta')).toBe(false)
    expect(clears.has('builtin:unknown')).toBe(false)
    await clears.get(ALPHA)?.()
    expect(cleared).toBe(1)
  })

  it('keeps Clear data and Restart apart: a row with one has not the other', () => {
    const actions = createRowActions()
    actions.register({ matches: (entry) => entry.id === ALPHA, restart: async () => {} })
    expect(actions.restarts(list).has(ALPHA)).toBe(true)
    expect(actions.clears(list).has(ALPHA)).toBe(false)
  })

  it('reads the rows and the registrations at each ask, so a service that starts after the page is found', () => {
    const actions = createRowActions()
    const lookup = actions.clears(list)
    expect(lookup.has(ALPHA)).toBe(false)
    const remove = actions.register({ matches: (entry) => entry.id === ALPHA, clear: async () => {} })
    expect(lookup.has(ALPHA)).toBe(true)
    remove()
    expect(lookup.has(ALPHA)).toBe(false)
  })
})
