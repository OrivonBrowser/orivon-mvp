import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { NodeHosting } from '../node-hosting.js'
import { recordedHosting } from './check-hosting-rig.js'
import type { RecordedHosting } from './check-hosting-rig.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => {
  vi.restoreAllMocks()
  for (const made of rigs.splice(0)) made.dispose()
})

const node = { type: 'network-node', id: 'node', name: 'Site node', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as Integration
const files = { 'node.html': '<!doctype html><title>node</title>' }
const nextFiles = { 'node.html': '<!doctype html><title>node, new</title>' }
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

/** A host that answers the vectors that can be tried without a network the way a correct node does, and records the principal each check starts and ends under. */
function hosting (): RecordedHosting {
  return recordedHosting((): ConformanceInvoke => async (fn) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) })
}

/** The site installed with its search engine and its node, then serving a version that asks for more and carries other files. */
async function installedThenServing (nodes: NodeHosting) {
  const made = start({ site: { integrations: [searchDeclaration(), node], files } })
  const up = updatesRig(made, { nodes })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const first = await made.bundles.pinnedHash(ORIGIN)
  made.asked.length = 0
  made.serve({ version: '2.0.0', integrations: [searchDeclaration({ background: true }), node], files: nextFiles })
  return { made, up, first }
}

describe('an update of a site that offers an integration that runs as a page', () => {
  it('tests the node over the new files, pinned for the purpose, with the hosts of the site stopped first', async () => {
    const nodes = hosting()
    const { made, up, first } = await installedThenServing(nodes)
    nodes.start.mockClear()

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'updated' })
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).not.toBe(first)
    expect(nodes.start).toHaveBeenCalledTimes(1)
    expect(nodes.start.mock.calls[0]?.[0]).toMatchObject({ origin: ORIGIN, bundleHash: moved })
    const sleptFirst = Math.min(...up.sleep.mock.invocationCallOrder)
    expect(sleptFirst).toBeLessThan(nodes.start.mock.invocationCallOrder[0] ?? 0)
    expect(up.sleep.mock.calls.map(([principal]) => principal).sort()).toEqual([principalOf('node'), principalOf('search')].sort())
    expect(made.integrations.grants.list().map((grant) => grant.bundleHash)).toEqual([moved, moved])
  })

  it('leaves the old files pinned and every record as it was when the node fails its tests on the new ones', async () => {
    const nodes = hosting()
    const { made, up, first } = await installedThenServing(nodes)
    const before = made.integrations.grants.list()
    nodes.start.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(outcome.outcome === 'refused' ? outcome.words.join(' ') : '').toContain('nothing of this site was updated')
    expect(made.asked.at(-1)?.title).toBe('Not updated')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'node.html'))).toBe(files['node.html'])
    expect(made.integrations.grants.list()).toEqual(before)
    expect(up.relaunch).toHaveBeenCalled()
  })

  it('clears nothing of an integration of another type while a check can still fail: it sleeps, and ends only once every check passed', async () => {
    const nodes = hosting()
    const made = start({ site: { integrations: [scoreDeclaration(), node], files } })
    const up = updatesRig(made, { nodes })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.serve({ version: '2.0.0', integrations: [{ ...searchDeclaration(), id: 'score', name: 'Now a search' }, node], files: nextFiles })
    nodes.start.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(up.sleep).toHaveBeenCalledWith(principalOf('score'))
    expect(up.end).not.toHaveBeenCalled()

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(up.end).toHaveBeenCalledWith(principalOf('score'))
  })

  it('tests the node under an identity of its own, so ending the test host clears nothing the installed node stored', async () => {
    const nodes = hosting()
    const { up } = await installedThenServing(nodes)
    nodes.start.mockClear()
    nodes.specs.length = 0
    nodes.ended.length = 0

    await up.updates.check(ORIGIN)

    // The one host the check starts is the test principal's, which is cleared before it starts and ended after it: the installed node's principal is never started, cleared or ended.
    expect(nodes.specs.map((spec) => spec.principal)).toEqual([testPrincipal(ORIGIN, 'node')])
    expect(nodes.specs.map((spec) => spec.kind)).toEqual(['install-check'])
    expect(nodes.ended).toEqual([testPrincipal(ORIGIN, 'node'), testPrincipal(ORIGIN, 'node')])
    expect(nodes.ended).not.toContain(principalOf('node'))
  })

  it('stops before it pins anything when a host will not stop', async () => {
    const nodes = hosting()
    const { made, up, first } = await installedThenServing(nodes)
    nodes.start.mockClear()
    up.sleep.mockRejectedValueOnce(new Error('still busy'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused', words: [expect.stringContaining('is still running')] })
    expect(nodes.start).not.toHaveBeenCalled()
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
  })

  it('says nothing of this site was updated, and pins nothing, when this build has no host to test it in', async () => {
    const { made, first } = await installedThenServing(hosting())
    const before = made.integrations.grants.list()

    const outcome = await updatesRig(made).updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(outcome.outcome === 'refused' ? outcome.words.join(' ') : '').toContain('nothing of this site was updated')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(made.integrations.grants.list()).toEqual(before)
  })
})
