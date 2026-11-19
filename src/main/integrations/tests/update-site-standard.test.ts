import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { ORIGIN, TRADE, createRig, standardDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** A host whose page refuses every call with `invalid`, as a node that checks its arguments does. */
const hosts: NodeHosting = {
  start: async (): Promise<StartedNode> => ({
    ok: true,
    invokeFor: (): ConformanceInvoke => async () => { throw Object.assign(new Error('refused'), { code: 'invalid' }) },
    end: async () => {}
  })
}

const node = { type: 'network-node', id: 'node', name: 'Trade node', codes: [TRADE], entry: 'node.html' } as Integration
const files = { 'node.html': '<!doctype html><title>node</title>' }
const REFUSED_WITH_INVALID = { fn: 'getUTXOs', args: ['aa'], expect: { kind: 'error', code: 'invalid' } }
const REFUSED_WITH_LIMIT = { fn: 'getUTXOs', args: ['aa'], expect: { kind: 'error', code: 'limit' } }

/** The module the site defines, with the vectors a developer writes for it. */
function tradeWith (vectors: readonly unknown[]): string {
  const module = moduleJson()
  module.code = TRADE
  module.behaviour.vectors = vectors
  return JSON.stringify(module)
}

/** The site installed with its standard and the node that answers it, then serving a version whose standard has other vectors. */
async function installedThenServing (installed: string, next: string) {
  const made = createRig({ site: { integrations: [standardDeclaration(installed), node], files: { ...files, 'trade.json': installed } } })
  rigs.push(made)
  const up = updatesRig(made, { nodes: hosts })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.serve({ version: '2.0.0', integrations: [standardDeclaration(next), node], files: { ...files, 'trade.json': next } })
  return { made, up }
}

describe('an update of a site that edits the vectors of a standard it defines', () => {
  it('tests its node against the new vectors, and refuses when the node fails one the old vectors did not have', async () => {
    const before = tradeWith([REFUSED_WITH_INVALID])
    const { made, up } = await installedThenServing(before, tradeWith([REFUSED_WITH_LIMIT]))

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(made.registry.view.lookup(TRADE)?.behaviour.vectors).toEqual([REFUSED_WITH_INVALID])
  })

  it('updates, and holds the new definition, when the node passes the new vectors', async () => {
    const extra = { fn: 'getUTXOs', args: ['bb'], expect: { kind: 'error', code: 'invalid' } }
    const { made, up } = await installedThenServing(tradeWith([REFUSED_WITH_INVALID]), tradeWith([REFUSED_WITH_INVALID, extra]))

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(made.registry.view.lookup(TRADE)?.behaviour.vectors).toEqual([REFUSED_WITH_INVALID, extra])
  })
})
