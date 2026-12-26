import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createHostPool } from '../host-pool.js'
import type { HostSpec } from '../host-pool.js'
import { netChanged, startWithNewNet } from '../net-change.js'
import { forkRig } from './host-fakes.js'

const NODE = 'integration:https://node.example#node'
const NET = { net: { tcp: { connect: ['a.example:443'] } } }

const rows = (state: IntegrationEntry['state'], capabilities: object = NET) => ({
  entries: () => [{ principal: NODE, state, declaration: { capabilities } }] as unknown as IntegrationEntry[]
})

const spec = (egress: boolean): HostSpec => ({ principal: NODE, origin: 'https://node.example', declarationId: 'node', kind: 'installed', allowedInPrivate: true, background: false, egress, tunnel: false, entryUrl: 'https://node.example/node.html', source: { storage: undefined as never, bundleHash: 'h' } })

describe('a host whose network declaration changed', () => {
  const atStart = [{ principal: NODE, egress: true }]
  const live = new Set([NODE])

  it('is not one for a row switched off, however it was started', () => {
    expect([...netChanged(atStart, live, rows('off'))]).toEqual([])
    expect([...netChanged(atStart, live, rows('on'))]).toEqual([])
  })

  it('is one when the declaration says otherwise, and not one whose rows are gone or that is not running', () => {
    expect([...netChanged(atStart, live, rows('on', {}))]).toEqual([NODE])
    expect([...netChanged([{ principal: NODE, egress: false }], live, rows('off'))]).toEqual([NODE])
    expect([...netChanged(atStart, live, { entries: () => [] })]).toEqual([])
    expect([...netChanged(atStart, new Set(), rows('on', {}))]).toEqual([])
  })

  it('leaves and starts again with what it stored', async () => {
    const forks = forkRig()
    const clearStorage = vi.fn(async () => {})
    const pool = createHostPool({ privateSession: false, fork: forks.fork, clearStorage, exitWaitMs: 50 })
    await pool.acquire(NODE, () => spec(true))
    const applied = vi.fn(async () => {})
    await startWithNewNet(pool, NODE, applied)
    expect(pool.live()).toEqual([])
    expect(applied).toHaveBeenCalledWith(NODE)
    expect(clearStorage).not.toHaveBeenCalled()
    await pool.acquire(NODE, () => spec(false))
    expect(forks.fork.mock.calls.at(-1)?.[0].egress).toBe(false)
  })
})
