import { describe, expect, it } from 'vitest'
import { createPageNode, declaredLoopbackPort, declaredNodeOf } from '../../../../main/verifier/page-node.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { SWARM_API_PORT, SWARM_NODE_DECLARATION } from '../../integration/declaration.js'

const row = (over: Partial<IntegrationEntry> = {}): IntegrationEntry => ({
  id: 'https://swarm.orivon.eth#swarm-node', type: 'network-node', key: 'SWARM_0_1', name: 'Swarm node', provides: ['SWARM_0_1', 'SWARM_0_2'], builtIn: false, order: 1, state: 'on', declaration: SWARM_NODE_DECLARATION, ...over
} as IntegrationEntry)

describe('the browser reading the Swarm node as it reads any installed node', () => {
  it('finds the loopback port the package\'s declaration lists first, and the row that answers the node\'s code', () => {
    expect(declaredLoopbackPort(row())).toBe(SWARM_API_PORT)
    expect(declaredNodeOf([row()], 'SWARM_0_1')).toEqual({ name: 'Swarm node', port: SWARM_API_PORT, on: true })
    expect(declaredNodeOf([row({ state: 'off' })], 'SWARM_0_1')).toEqual({ name: 'Swarm node', port: SWARM_API_PORT, on: false })
    expect(declaredNodeOf([row({ key: 'IPFS_0_1' })], 'SWARM_0_1')).toBeUndefined()
  })

  it('serves the endpoint of the installed row, says why when none is installed or the row is off, and tells its listeners when that changes', () => {
    let rows: readonly IntegrationEntry[] = []
    const node = createPageNode({ node: () => declaredNodeOf(rows, 'SWARM_0_1'), missing: 'not installed' })
    let told = 0
    node.onChange(() => { told += 1 })
    expect(node.state()).toEqual({ state: 'off', reason: 'not installed' })
    rows = [row()]
    expect(node.refresh()).toBe(true)
    expect(node.state()).toEqual({ state: 'ready', peers: 0 })
    expect(node.endpoint()).toBe(`http://127.0.0.1:${String(SWARM_API_PORT)}`)
    rows = [row({ state: 'off' })]
    expect(node.refresh()).toBe(true)
    expect(node.state()).toMatchObject({ state: 'off' })
    expect(node.refresh()).toBe(false)
    expect(told).toBe(2)
  })
})
