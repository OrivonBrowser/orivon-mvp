import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, builtIn, installed, seeded } from '../../integrations/tests/support.js'
import { rowActionsOf } from '../../integrations/row-actions.js'
import { clearHostOffers, lendDeleteKeptElsewhere } from '../../integration-host/host-offer-hook.js'
import type { SubsystemContext } from '../../registry.js'
import { registerAgentClear } from '../delete-data.js'

const { closed } = vi.hoisted(() => ({ closed: [] as string[] }))
vi.mock('../../integration-host/panel-view.js', () => ({ closePanelsOf: (principal: string) => { closed.push(principal) } }))

const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
const ID = `${ORIGIN}#helper`
const rows = (): readonly IntegrationEntry[] => seeded(installed(helper, 'ai-agent'), builtIn('other', 'network-node', 'BTC_NET_0_1'))

afterEach(() => { clearHostOffers(); closed.length = 0 })

describe('the Clear data button of an AI agent', () => {
  it('is on an agent\'s row alone, and ends that agent\'s host with its panels closed and tells the windows', async () => {
    const ended: string[] = []
    const ctx = { integrationHost: { end: async (principal: string) => { ended.push(principal) } } } as unknown as SubsystemContext
    const told = vi.fn()
    registerAgentClear(ctx, told)
    const clears = rowActionsOf(ctx).clears(rows)
    const principal = rows()[0]?.principal
    expect(clears.has(ID)).toBe(true)
    expect(clears.has('builtin:other')).toBe(false)
    await clears.get(ID)?.()
    expect(closed).toEqual([principal])
    expect(ended).toEqual([principal])
    expect(told.mock.calls).toEqual([[principal]])
  })

  it('deletes what the agent\'s package has still to bring in before its session is cleared, and says it is done only when both are', async () => {
    const order: string[] = []
    const ctx = { integrationHost: { end: async () => { order.push('session') } } } as unknown as SubsystemContext
    const told = vi.fn()
    registerAgentClear(ctx, told)
    const principal = rows()[0]?.principal ?? ''
    lendDeleteKeptElsewhere(principal, async () => { await Promise.resolve(); order.push('elsewhere') })
    await rowActionsOf(ctx).clears(rows).get(ID)?.()
    expect(order).toEqual(['elsewhere', 'session'])
    expect(told).toHaveBeenCalledOnce()
    lendDeleteKeptElsewhere(principal, async () => { throw new Error('busy') })
    await expect(rowActionsOf(ctx).clears(rows).get(ID)?.()).rejects.toThrow('busy')
    expect(told).toHaveBeenCalledOnce()
  })

  it('fails while the host service is not running, as a press on it must say so', async () => {
    const ctx = { integrationHost: undefined } as unknown as SubsystemContext
    registerAgentClear(ctx, () => {})
    await expect(rowActionsOf(ctx).clears(rows).get(ID)?.()).rejects.toThrow('the host service is not running')
  })
})
