// The person's choice for the Swarm node is the Swarm row of the load order: while it is Off the node's controller says so, with the place to switch it on, and starts nothing;
// a flip is noticed once and the controller's listeners hear it, so the Networks card and a bzz:// page follow.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setState } from '../../../../integrations/registry-edit.js'
import { modeOfEarlier } from '../../../../main/integrations/builtins/loading.js'
import { rowCarriesOf } from '../../../../main/preinstalled/listed.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { installed, seeded } from '../../../../main/integrations/tests/support.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../integration/declaration.js'
import { SWARM_PACKET } from '../../listing.js'

afterEach(() => { vi.resetModules() })

async function subsystem (): Promise<typeof import('../node-subsystem.js')> {
  vi.resetModules()
  return await import('../node-subsystem.js')
}

describe('the Swarm node while its row of the load order is Off', () => {
  it('says it is switched off and where the row is switched on, once the choice flips, and never names Settings', async () => {
    const swarm = await subsystem()
    let rowOn = true
    swarm.configureSwarmNode({ enabled: () => rowOn })
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_NODE_MISSING })
    const heard = vi.fn()
    swarm.swarmNode.onChange(heard)
    expect(swarm.swarmChoiceFlipped(), 'nothing changed').toBe(false)
    rowOn = false
    expect(swarm.swarmChoiceFlipped()).toBe(true)
    expect(swarm.swarmChoiceFlipped(), 'a flip is noticed once').toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(await swarm.swarmNode.ensure(), 'asking for the node starts nothing while the row is Off').toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(swarm.SWARM_SWITCHED_OFF).toContain('Integrations under Loading')
    expect(swarm.SWARM_SWITCHED_OFF).not.toContain('Settings')
    rowOn = true
    expect(swarm.swarmChoiceFlipped()).toBe(true)
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_NODE_MISSING })
  })
})

describe('the Swarm node as the list of nodes core follows knows it', () => {
  it('is lent with the popover\'s row and the name a site\'s evidence gives its endpoint, and a flip of the person\'s choice reaches the list', async () => {
    const swarm = await subsystem()
    const list = await import('../../../../main/verifier/local-nodes.js')
    let rowOn = true
    swarm.configureSwarmNode({ enabled: () => rowOn })
    expect(list.eachLocalNode()).toHaveLength(0)
    swarm.lendSwarmNode()
    expect(list.eachLocalNode()).toHaveLength(1)
    expect(list.eachLocalNode()[0]).toBe(swarm.swarmNode)
    const endpoint = swarm.swarmNode.endpoint()
    expect(list.lentEndpointRows(undefined)).toEqual([{ label: 'Swarm node, on this computer', urls: [endpoint] }])
    expect(list.lentEndpointNames(undefined)).toEqual({ [endpoint]: "Orivon's Swarm node" })
    expect(list.localNodeChoicesFlipped()).toBe(false)
    rowOn = false
    expect(list.localNodeChoicesFlipped()).toBe(true)
    expect(list.localNodeChoicesFlipped(), 'a flip is noticed once').toBe(false)
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
  })
})

describe('the Swarm node while the person\'s earlier switch left the Swarm row Off', () => {
  it('follows the row as main reads it: the node says it is switched off and asking for it starts nothing', async () => {
    const origin = originOf(SWARM_PACKET)
    const row = `${origin}#swarm@bzz`
    const added = seeded(installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, origin), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, origin, { row: { record: SWARM_RECORD } }))
    const edit = setState(added, { id: row, key: 'bzz' }, 'off')
    if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
    const carries = rowCarriesOf([SWARM_PACKET])
    const swarm = await subsystem()
    swarm.configureSwarmNode({ enabled: () => modeOfEarlier(edit.entries, carries, 'swarm-node') !== 'off' })
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(await swarm.swarmNode.ensure()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
  })
})
