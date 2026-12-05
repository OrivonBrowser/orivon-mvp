import { describe, expect, it } from 'vitest'
import { TrafficLedger } from '../traffic-ledger.js'
import { NODE_ROW_ID as IPFS_NODE } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

describe('the traffic the verifier host reports', () => {
  it('keeps the latest figures of a node it knows', () => {
    const ledger = new TrafficLedger(new Set([IPFS_NODE]))
    ledger.record(IPFS_NODE, 2, 100)
    ledger.record(IPFS_NODE, 1, 150)
    expect(ledger.read(IPFS_NODE)).toEqual({ active: 1, bytes: 150 })
  })

  it('keeps nothing of a name it does not know', () => {
    const ledger = new TrafficLedger(new Set([IPFS_NODE]))
    ledger.record('made-up', 9, 9_000)
    expect(ledger.read('made-up')).toEqual({ active: 0, bytes: 0 })
  })

  it('adds the bytes of a host that is gone to the total, and has nothing in flight after it', () => {
    const ledger = new TrafficLedger(new Set(['swarm-node']))
    ledger.record('swarm-node', 3, 400)
    ledger.fold()
    expect(ledger.read('swarm-node')).toEqual({ active: 0, bytes: 400 })
    ledger.open()
    ledger.record('swarm-node', 1, 50)
    expect(ledger.read('swarm-node')).toEqual({ active: 1, bytes: 450 })
  })

  it('ignores a report that arrives after its host was folded, so the bytes are not counted twice', () => {
    const ledger = new TrafficLedger(new Set([IPFS_NODE]))
    ledger.record(IPFS_NODE, 3, 400)
    ledger.fold()
    ledger.record(IPFS_NODE, 3, 450)
    ledger.fold()
    expect(ledger.read(IPFS_NODE)).toEqual({ active: 0, bytes: 400 })
  })

  it('counts the reports of the next host once it has started', () => {
    const ledger = new TrafficLedger(new Set([IPFS_NODE]))
    ledger.record(IPFS_NODE, 3, 400)
    ledger.fold()
    ledger.open()
    ledger.record(IPFS_NODE, 1, 50)
    expect(ledger.read(IPFS_NODE)).toEqual({ active: 1, bytes: 450 })
  })
})
