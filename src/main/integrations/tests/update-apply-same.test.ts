// `applyUpdate` over integrations whose declarations are all the ones accepted, with the files they run from another version: the case a code-only
// change makes. It has to move the bundle, check the integration again over the new files, and start the hosts again, with nothing asked.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import { applyUpdate } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const resolver: Integration = { type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces: ['.sol'], entry: 'resolver.html' } as Integration
const principal = integrationPrincipal(ORIGIN, 'sol') ?? ''
const page = (words: string): Record<string, string> => ({ 'resolver.html': `<!doctype html><title>${words}</title>` })

async function planOf (made: Rig, deps: Rig['deps']): Promise<UpdatePlan> {
  const planned = await buildInstallPlan({ ...deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  return planUpdate({ ...deps, skipRunnableGate: true }, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
}

describe('an update of integrations that are all as they were accepted, over files that changed', () => {
  async function setUp () {
    const made = start({ site: { integrations: [resolver], files: page('one') } })
    const deps = { ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }
    expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
    return { made, deps, hosts, relaunch: vi.fn(async () => {}) }
  }

  it('moves the pinned bundle to the new files, rewrites the record with the new hash and starts the hosts again', async () => {
    const { made, deps, hosts, relaunch } = await setUp()
    const first = await made.bundles.pinnedHash(ORIGIN)
    expect(made.integrations.grants.get(principal)?.bundleHash).toBe(first)
    expect(made.integrations.grants.get(principal)?.version).toBe('1.0.0')
    made.serve({ version: '1.0.1', integrations: [resolver], files: page('two') })
    const update = await planOf(made, deps)
    expect(update.items.map((item) => item.kind)).toEqual(['same'])
    expect(update.asks).toBe(false)
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)
    expect(applied).toEqual({ ok: true, bundleHash: expect.any(String) })
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).toBeDefined()
    expect(moved).not.toBe(first)
    expect(applied.ok && applied.bundleHash).toBe(moved)
    expect(made.integrations.grants.get(principal)?.bundleHash).toBe(moved)
    expect(made.integrations.grants.get(principal)?.version).toBe('1.0.1')
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'resolver.html'))).toContain('two')
    expect(hosts.sleep).toHaveBeenCalledWith(principal)
    expect(hosts.end).not.toHaveBeenCalled()
    expect(relaunch).toHaveBeenCalled()
    expect(made.asked).toEqual([])
  })

  it('checks the integration again over the new files and records the new report', async () => {
    const { made, deps, hosts, relaunch } = await setUp()
    const before = made.integrations.grants.get(principal)?.conformance
    made.serve({ version: '1.0.1', integrations: [resolver], files: page('two') })
    const start = vi.fn(refusingNodes.start)
    const update = await planOf(made, { ...deps, nodes: { start } })
    const applied = await applyUpdate({ ...deps, nodes: { start }, hosts, relaunch }, update, new Map(), ORIGIN)
    expect(applied.ok).toBe(true)
    expect(start).toHaveBeenCalledTimes(1)
    expect(made.integrations.grants.get(principal)?.conformance?.at).toBeGreaterThanOrEqual(before?.at ?? 0)
  })

  it('leaves the pin and the record as they were, and starts the hosts again, when the new files fail their check', async () => {
    const { made, deps, hosts, relaunch } = await setUp()
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', integrations: [resolver], files: page('two') })
    const failing = { ...deps, nodes: { start: async () => ({ ok: false, reason: 'at-capacity' }) as const } }
    const update = await planOf(made, failing)
    const applied = await applyUpdate({ ...failing, hosts, relaunch }, update, new Map(), ORIGIN)
    expect(applied).toMatchObject({ ok: false, refusal: { code: 'node-not-started' } })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(made.integrations.grants.get(principal)?.bundleHash).toBe(first)
    expect(relaunch).toHaveBeenCalled()
  })
})
