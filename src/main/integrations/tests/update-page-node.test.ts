import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const node = { type: 'network-node', id: 'node', name: 'Site node', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as Integration
const files = { 'node.html': '<!doctype html><title>node</title>' }

/** A host that answers the vectors that can be tried without a network the way a correct node does. */
function hosting (): NodeHosting & { readonly start: ReturnType<typeof vi.fn<NodeHosting['start']>> } {
  return {
    start: vi.fn(async (): Promise<StartedNode> => ({
      ok: true,
      invokeFor: (): ConformanceInvoke => async (fn) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) },
      end: async () => {}
    }))
  }
}

describe('an update of a site that offers an integration that runs as a page', () => {
  it('is refused whole in words about an update, with no host started, and leaves every record and the files as they were', async () => {
    const made = start({ site: { integrations: [searchDeclaration(), node], files } })
    const nodes = hosting()
    const up = updatesRig(made, { nodes })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const hostsStarted = nodes.start.mock.calls.length
    const before = made.integrations.grants.list()
    const pinned = await made.bundles.pinnedHash(ORIGIN)
    made.asked.length = 0
    made.serve({ integrations: [searchDeclaration({ background: true }), node], files: { 'node.html': '<!doctype html><title>node, new</title>' } })

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(outcome.outcome === 'refused' ? outcome.words.join(' ') : '').toContain('nothing of this site was updated')
    expect(made.asked.at(-1)?.title).toBe('Not updated')
    expect(nodes.start.mock.calls.length).toBe(hostsStarted)
    expect(made.integrations.grants.list()).toEqual(before)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(up.sleep).not.toHaveBeenCalled()
  })
})
