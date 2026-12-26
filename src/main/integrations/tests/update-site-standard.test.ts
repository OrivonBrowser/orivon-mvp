import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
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

describe('an update that brings a new code of the site\'s own standard', () => {
  it('asks about it and grants it to the integration that uses it', async () => {
    const coded = (code: string): { declaration: Integration, file: string } => {
      const module = moduleJson()
      module.code = code
      module.behaviour.vectors = []
      const file = JSON.stringify(module)
      return { declaration: standardDeclaration(file, { code }), file }
    }
    const next = TRADE.replace('0_1', '0_2')
    const user = (code: string): Integration => ({ ...node, codes: [code] } as Integration)
    const helper = (code: string): Integration => ({ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', uses: [{ code, why: 'To trade.' }] } as unknown as Integration)
    const before = coded(TRADE)
    const made = createRig({ site: { integrations: [before.declaration, user(TRADE), helper(TRADE)], files: { ...files, 'trade.json': before.file } } })
    rigs.push(made)
    const up = updatesRig(made, { nodes: hosts })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const after = coded(next)
    made.serve({ version: '2.0.0', integrations: [after.declaration, user(next), helper(next)], files: { ...files, 'trade.json': after.file } })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    const held = made.integrations.grants.get(integrationPrincipal(ORIGIN, 'search') ?? '')?.uses ?? []
    expect(held.map((use) => use.code)).toEqual([next])
    expect(held[0]?.groups.length).toBeGreaterThan(0)
  })
})

describe('an update that rewords a group of the site\'s own standard', () => {
  /** The module with its words for every group changed, or not. */
  const worded = (words?: string): { declaration: Integration, file: string } => {
    const module = moduleJson()
    module.code = TRADE
    module.behaviour.vectors = []
    if (words !== undefined) for (const group of Object.values(module.groups) as Array<{ words: string }>) group.words = words
    const file = JSON.stringify(module)
    return { declaration: standardDeclaration(file), file }
  }
  const helper = { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', uses: [{ code: TRADE, why: 'To trade.' }] } as unknown as Integration
  const principal = integrationPrincipal(ORIGIN, 'search') ?? ''

  it('asks the integration that uses it again, and what the person says yes to is held by the record and the broker', async () => {
    const before = worded()
    const made = createRig({ site: { integrations: [before.declaration, node, helper], files: { ...files, 'trade.json': before.file } } })
    rigs.push(made)
    const up = updatesRig(made, { nodes: hosts })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const groups = made.integrations.grants.get(principal)?.uses.find((use) => use.code === TRADE)?.groups ?? []
    expect(groups.length).toBeGreaterThan(0)
    const elsewhere = integrationPrincipal('https://other.example', 'search') ?? ''
    const record = made.integrations.grants.get(principal)
    if (record === undefined) throw new Error('no record')
    made.integrations.grants.put({ ...record, principal: elsewhere, origin: 'https://other.example' })
    made.asked.length = 0
    const after = worded('Do something else with it')
    made.serve({ version: '2.0.0', integrations: [after.declaration, node, helper], files: { ...files, 'trade.json': after.file } })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(JSON.stringify(made.asked)).toContain('Do something else with it')
    const held = made.integrations.grants.get(principal)?.uses.find((use) => use.code === TRADE)?.groups ?? []
    expect(held).toEqual(groups)
    expect(made.use.grantedPrincipal(principal).find((grant) => grant.code === TRADE)).toBeDefined()
    // Another site's integration that used the code loses it from its record too, as it does from the broker.
    expect(made.integrations.grants.get(elsewhere)?.uses).toEqual([{ code: TRADE, groups: [] }])
  })
})
