import { describe, expect, it, vi } from 'vitest'
import { AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import { rowActionsOf } from '../../integrations/row-actions.js'
import type { SubsystemContext } from '../../registry.js'
import { registerAgentClear, seatDataDeleted } from '../delete-data.js'
import { AGENT_PRINCIPAL } from '../../builtin-agent/host-spec.js'

const { closed } = vi.hoisted(() => ({ closed: [] as string[] }))
vi.mock('../../integration-host/panel-view.js', () => ({ closePanelsOf: (principal: string) => { closed.push(principal) } }))

const rows = (): readonly IntegrationEntry[] => seeded(builtIn('agent', 'ai-agent', 'ai-agent', { id: AGENT_ROW_ID }), builtIn('other', 'network-node', 'BTC_NET_0_1'))

describe('the Clear data button of the agent that comes with the browser', () => {
  it('is the agent\'s row alone, and ends the agent\'s host with its panels closed and tells the windows', async () => {
    const ended: string[] = []
    const ctx = { integrationHost: { end: async (principal: string) => { ended.push(principal) } } } as unknown as SubsystemContext
    const told = vi.fn()
    seatDataDeleted(told)
    registerAgentClear(ctx)
    const clears = rowActionsOf(ctx).clears(rows)
    expect(clears.has(AGENT_ROW_ID)).toBe(true)
    expect(clears.has('builtin:other')).toBe(false)
    await clears.get(AGENT_ROW_ID)?.()
    expect(closed).toEqual([AGENT_PRINCIPAL])
    expect(ended).toEqual([AGENT_PRINCIPAL])
    expect(told).toHaveBeenCalledOnce()
  })

  it('fails while the host service is not running, as a press on it must say so', async () => {
    const ctx = { integrationHost: undefined } as unknown as SubsystemContext
    registerAgentClear(ctx)
    await expect(rowActionsOf(ctx).clears(rows).get(AGENT_ROW_ID)?.()).rejects.toThrow('the host service is not running')
  })
})
