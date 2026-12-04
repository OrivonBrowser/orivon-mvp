// An accepted update moves the capability kinds of an installed integration in the broker's ledger: nothing wider is granted before the person
// answers, a widened kind is granted as accepted, a narrower one is bounded without asking, and a kind the declaration drops is revoked. The
// record keeps no kind row.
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
import type { ItemAnswer } from '../install-prompt.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const tcp = (...hosts: string[]) => ({ net: { tcp: { connect: hosts } } })
const resolver = (capabilities: Record<string, unknown> | undefined, over: Record<string, unknown> = {}): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces: ['.sol'], entry: 'resolver.html', ...(capabilities === undefined ? {} : { capabilities }), ...over }) as Integration
const principal = integrationPrincipal(ORIGIN, 'sol') ?? ''
const page = { 'resolver.html': '<!doctype html><title>resolver</title>' }

async function setUp (installed: Integration) {
  const made = createRig({ site: { integrations: [installed], files: page } })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
  return { made, deps, hosts, relaunch: vi.fn(async () => {}) }
}

async function planTo (made: Rig, deps: Rig['deps'], next: Integration, version = '1.0.1'): Promise<UpdatePlan> {
  made.serve({ version, integrations: [next], files: page })
  const planned = await buildInstallPlan({ ...deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  return planUpdate({ ...deps, skipRunnableGate: true }, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
}

/** The answer of a person who presses Update on every row the question drew. */
const yes = (update: UpdatePlan): ReadonlyMap<string, ItemAnswer> => new Map(update.items.map((item) => [item.id, { id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })), uses: [] }]))

const held = async (made: Rig): Promise<Record<string, readonly string[]>> => Object.fromEntries((await made.broker.app.grants(principal)).map((grant) => [grant.capability, grant.patterns]))

describe('an update of an integration that lists capabilities', () => {
  it('grants nothing wider until it is answered, and the widened kind as accepted after', async () => {
    const { made, deps, hosts, relaunch } = await setUp(resolver(tcp('a.example:443')))
    const update = await planTo(made, deps, resolver(tcp('a.example:443', 'b.example:443')))
    expect(update.asks).toBe(true)
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443'] })
    expect(await applyUpdate({ ...deps, hosts, relaunch }, update, yes(update), ORIGIN)).toMatchObject({ ok: true })
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443', 'b.example:443'] })
    expect(made.integrations.grants.get(principal)?.grants.some((grant) => grant.id.startsWith('capability:'))).toBe(false)
  })

  it('does not widen a kind that was asked about when the update is applied with no answer for it', async () => {
    const { made, deps, hosts, relaunch } = await setUp(resolver(tcp('a.example:443')))
    const update = await planTo(made, deps, resolver(tcp('a.example:443', 'b.example:443')))
    expect(await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)).toMatchObject({ ok: true })
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443'] })
  })

  it('bounds a narrower kind and revokes a dropped one without asking', async () => {
    const { made, deps, hosts, relaunch } = await setUp(resolver({ ...tcp('a.example:443', 'b.example:443'), secrets: {} }))
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443', 'b.example:443'], secrets: [] })
    const update = await planTo(made, deps, resolver(tcp('a.example:443')))
    expect(update.asks).toBe(false)
    expect(await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)).toMatchObject({ ok: true })
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443'] })
  })

  it('registers the version the update moved to, and leaves the grants of a declaration that did not change as they were', async () => {
    const { made, deps, hosts, relaunch } = await setUp(resolver(tcp('a.example:443')))
    const update = await planTo(made, deps, resolver(tcp('a.example:443')), '1.0.2')
    expect(update.items.map((item) => item.kind)).toEqual(['same'])
    expect(await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)).toMatchObject({ ok: true })
    expect(await held(made)).toEqual({ 'tcp.connect': ['a.example:443'] })
    expect(await made.broker.versionFloorFor(principal)).toBe('1.0.2')
  })

  it('forgets the old kinds on a change of type and grants what the new declaration lists, as answered', async () => {
    const { made, deps, hosts, relaunch } = await setUp(resolver({ ...tcp('a.example:443'), secrets: {} }))
    const next = { type: 'search', id: 'sol', name: 'Sol search', url: 'https://search.example/?q=%s', capabilities: tcp('b.example:443') } as Integration
    const update = await planTo(made, deps, next)
    expect(update.items.map((item) => item.kind)).toEqual(['type-changed'])
    expect(await applyUpdate({ ...deps, hosts, relaunch }, update, yes(update), ORIGIN)).toMatchObject({ ok: true })
    expect(await held(made)).toEqual({ 'tcp.connect': ['b.example:443'] })
  })
})
