// The person's choice for the Swarm node is the Swarm row of the load order: while it is Off the node's controller says so, with the place to switch it on, and starts nothing;
// a flip is noticed once and the controller's listeners hear it, so the Networks card and a bzz:// page follow.
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.resetModules() })

async function subsystem (): Promise<typeof import('../swarm-node-subsystem.js')> {
  vi.resetModules()
  return await import('../swarm-node-subsystem.js')
}

describe('the Swarm node while its row of the load order is Off', () => {
  it('says it is switched off and where the row is switched on, once the choice flips, and never names Settings', async () => {
    const swarm = await subsystem()
    let rowOn = true
    swarm.configureSwarmNode({ enabled: () => rowOn })
    expect(swarm.swarmNodeState()).toEqual({ state: 'off', reason: swarm.SWARM_NODE_MISSING })
    const heard = vi.fn()
    swarm.swarmNode.onChange(heard)
    expect(swarm.swarmChoiceFlipped(), 'nothing changed').toBe(false)
    rowOn = false
    expect(swarm.swarmChoiceFlipped()).toBe(true)
    expect(swarm.swarmChoiceFlipped(), 'a flip is noticed once').toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(swarm.swarmNodeState()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(await swarm.swarmNode.ensure(), 'asking for the node starts nothing while the row is Off').toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(swarm.SWARM_SWITCHED_OFF).toContain('Integrations under Loading')
    expect(swarm.SWARM_SWITCHED_OFF).not.toContain('Settings')
    rowOn = true
    expect(swarm.swarmChoiceFlipped()).toBe(true)
    expect(swarm.swarmNodeState()).toEqual({ state: 'off', reason: swarm.SWARM_NODE_MISSING })
  })
})
