// A build that carries a newer version of the IPFS package's packet reaches a profile that already holds the earlier one only through the update path: a start
// compares no files, and the page-hosted `network-node` is judged as any other (tested in a host, over the new files). This reads the real declaration, so a change to
// it that the update path would refuse shows here.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_ICON, IPFS_NODE_DECLARATION, NODE_ENTRY, NODE_SCRIPT_PATH, STORAGE_WORKER_PATH } from '../../../packages/ipfs/node/declaration.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { recordedHosting } from './check-hosting-rig.js'
import type { RecordedHosting } from './check-hosting-rig.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const made of rigs.splice(0)) made.dispose()
})

/** The node's picture, a file its declaration names, as the packet ships it. */
const icon = readFileSync(`src/packages/ipfs/${IPFS_ICON}`, 'utf8')
const files = { [NODE_ENTRY]: '<!doctype html><title>node</title>', [IPFS_ICON]: icon, [NODE_SCRIPT_PATH.slice(1)]: 'page code 1', [STORAGE_WORKER_PATH.slice(1)]: 'worker code 1' }
const nextFiles = { [NODE_ENTRY]: '<!doctype html><title>node, new</title>', [IPFS_ICON]: icon, [NODE_SCRIPT_PATH.slice(1)]: 'page code 2', [STORAGE_WORKER_PATH.slice(1)]: 'worker code 2' }

/** What a correct node answers to the vectors of its standards that expect a shape, which the vectors do not state. */
const SHAPES: Readonly<Record<string, unknown>> = {
  pins: [],
  published: { relay: 'none', reachable: false, reach: 'off', sites: [] },
  nameKept: [],
  keys: [],
  importBegin: { chunkBytes: 1 },
  importChunk: { received: 0 }
}

/** The arguments of a call as a vector states them: bytes as hex. */
const keyOf = (fn: string, args: readonly unknown[]): string => `${fn} ${JSON.stringify(args, (_name, value: unknown) => value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value)}`

/** A node that answers the vectors of `code` as each states: its refusals, its value, and a plausible answer where only a shape is stated. Live vectors are not run. */
function correctNode (code: string): ConformanceInvoke {
  const vectors = new Map<string, StandardModule['behaviour']['vectors'][number]['expect']>()
  for (const vector of OFFICIAL_MODULES.find((each) => each.code === code)?.behaviour.vectors ?? []) {
    if (vector.live !== true) vectors.set(keyOf(vector.fn, vector.args), vector.expect)
  }
  return async (fn, args) => {
    const stated = vectors.get(keyOf(fn, args)) ?? { kind: 'error', code: 'invalid' } as const
    if (stated.kind === 'error') throw Object.assign(new Error(fn), { code: stated.code })
    return stated.kind === 'equals' ? stated.value : SHAPES[fn]
  }
}

/** A host that answers the vectors that can be tried without a network the way a correct node does, and records the principal each check starts and ends under. */
function hosting (): RecordedHosting {
  return recordedHosting((_request, code): ConformanceInvoke => correctNode(code))
}

/** The site serving the first version of the packet, installed through the install runner. */
async function installed () {
  const made = createRig({ site: { integrations: [IPFS_NODE_DECLARATION], files } })
  rigs.push(made)
  const nodes = hosting()
  const up = updatesRig(made, { nodes })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const first = await made.bundles.pinnedHash(ORIGIN)
  nodes.start.mockClear()
  nodes.specs.length = 0
  nodes.ended.length = 0
  return { made, nodes, up, first }
}

/** What an update that was refused says, and nothing when it was not. */
const wordsOf = (outcome: { readonly outcome: string, readonly words?: readonly string[] | string }): string => [outcome.words ?? []].flat().join(' ')

describe('a newer version of the IPFS package\'s packet with other page files', () => {
  it('reloads through the update path with the same declaration: the node is tested in a host over the new files, and nothing is refused as untestable', async () => {
    const { made, nodes, up, first } = await installed()
    made.serve({ version: '1.0.1', integrations: [IPFS_NODE_DECLARATION], files: nextFiles })

    const outcome = await up.updates.reload(ORIGIN)

    expect(wordsOf(outcome)).not.toMatch(/cannot test|nothing of this site was updated/)
    expect(outcome).toMatchObject({ outcome: 'updated' })
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).not.toBe(first)
    expect(nodes.start).toHaveBeenCalledTimes(1)
    expect(nodes.start.mock.calls[0]?.[0]).toMatchObject({ origin: ORIGIN, bundleHash: moved })
    // The host it starts and ends is the test principal's: the installed node's principal is never started, cleared or ended by the check.
    expect(nodes.specs.map((spec) => spec.principal)).toEqual([testPrincipal(ORIGIN, IPFS_NODE_DECLARATION.id)])
    expect(nodes.ended).not.toContain(integrationPrincipal(ORIGIN, IPFS_NODE_DECLARATION.id))
    expect(made.integrations.grants.list().map((grant) => grant.bundleHash)).toEqual([moved])
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, NODE_SCRIPT_PATH.slice(1)))).toBe('page code 2')
  })

  it('updates at a check with the same declaration, with no question: the node is tested in a host over the new files, as a reload tests it', async () => {
    const { made, nodes, up, first } = await installed()
    made.asked.length = 0
    made.serve({ version: '1.0.1', integrations: [IPFS_NODE_DECLARATION], files: nextFiles })

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'updated' })
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).not.toBe(first)
    expect(made.asked).toEqual([])
    expect(nodes.start).toHaveBeenCalledTimes(1)
    expect(nodes.start.mock.calls[0]?.[0]).toMatchObject({ origin: ORIGIN, bundleHash: moved })
    // The host it starts and ends is the test principal's: the installed node's principal is never started, cleared or ended by the check.
    expect(nodes.specs.map((spec) => spec.principal)).toEqual([testPrincipal(ORIGIN, IPFS_NODE_DECLARATION.id)])
    expect(nodes.ended).not.toContain(integrationPrincipal(ORIGIN, IPFS_NODE_DECLARATION.id))
    expect(made.integrations.grants.list().map((grant) => grant.bundleHash)).toEqual([moved])
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, NODE_SCRIPT_PATH.slice(1)))).toBe('page code 2')
  })

  it('keeps the old files at a check when the node fails its test over the new ones, and tests those files once, not at every look', async () => {
    const { made, nodes, up, first } = await installed()
    made.asked.length = 0
    made.serve({ version: '1.0.1', integrations: [IPFS_NODE_DECLARATION], files: nextFiles })
    nodes.start.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(nodes.start).toHaveBeenCalledTimes(1)
    expect(made.asked).toEqual([])
  })

  it('updates at a check when the newer declaration asks for more: the node is tested over the new files, and the person is asked first', async () => {
    const { made, nodes, up, first } = await installed()
    const wider = { ...IPFS_NODE_DECLARATION, capabilities: { ...IPFS_NODE_DECLARATION.capabilities, net: { ...IPFS_NODE_DECLARATION.capabilities?.net, concurrentSockets: 400 } } }
    made.serve({ version: '1.0.1', integrations: [wider], files: nextFiles })

    const outcome = await up.updates.check(ORIGIN)

    expect(wordsOf(outcome)).not.toMatch(/cannot test|nothing of this site was updated/)
    expect(outcome).toMatchObject({ outcome: 'updated' })
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
    expect(nodes.start).toHaveBeenCalledTimes(1)
    expect(made.asked.length).toBeGreaterThan(0)
  })

  it('is refused, with the old files pinned, only when the node fails its test over the new ones', async () => {
    const { made, nodes, up, first } = await installed()
    made.serve({ version: '1.0.1', integrations: [IPFS_NODE_DECLARATION], files: nextFiles })
    nodes.start.mockResolvedValueOnce({ ok: false, reason: 'the page did not load' })

    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
  })
})
