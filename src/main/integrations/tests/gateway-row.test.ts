// The install question's row for the web hosts a name resolver lists as gateways: one required row naming them, recorded as accepted, and asked
// again by an update only for a host the accepted declaration did not list.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration, NameGateway } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { GATEWAYS_GRANT_ID, gatewaysRow } from '../gateway-words.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import { installedOf, planUpdate } from '../update-plan.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { NAMESPACE, resolverOf } from './name-call-world.js'

const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>', 'host.html': '<!doctype html><title>host</title>' }
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const gateway = (host: string): NameGateway => ({ host, namespace: NAMESPACE })
const resolverWith = (...hosts: string[]): Integration => ({ ...resolverOf(undefined), gateways: hosts.map(gateway), entry: 'resolver.html' }) as Integration

async function installed (declaration: Integration): Promise<{ made: Rig, deps: Rig['deps'] }> {
  const made = createRig({ site: { integrations: [declaration], files: FILES } })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  return { made, deps }
}

async function updateTo (made: Rig, deps: Rig['deps'], next: Integration) {
  made.serve({ version: '1.0.1', integrations: [next], files: FILES })
  const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  return planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
}

describe('the gateways row of a name resolver', () => {
  it('is one required row naming every host, and the record holds it on once the person accepted', async () => {
    const { made } = await installed(resolverWith('names.example', 'sol.example.net'))
    const row = made.asked[0]?.choices?.find((choice) => choice.message === gatewaysRow([gateway('names.example'), gateway('sol.example.net')]).words)
    expect(row).toMatchObject({ fixed: true })
    const principal = integrationPrincipal(ORIGIN, 'demo') ?? ''
    expect(made.integrations.grants.get(principal)?.grants).toContainEqual({ id: GATEWAYS_GRANT_ID, risk: gatewaysRow([]).risk, optional: false, on: true })
  })

  it('is asked again by an update only for a host the accepted declaration did not list', async () => {
    const { made, deps } = await installed(resolverWith('names.example', 'sol.example.net'))
    const fewer = await updateTo(made, deps, resolverWith('names.example'))
    expect(fewer.asks).toBe(false)
    const more = await updateTo(made, deps, resolverWith('names.example', 'other.example'))
    expect(more.asks).toBe(true)
    expect(more.items[0]?.grants.map((grant) => grant.id)).toEqual([GATEWAYS_GRANT_ID])
  })
})

describe('the link hosts of a protocol integration', () => {
  const protocolWith = (...hosts: string[]): Integration => ({ type: 'protocol', id: 'pages', name: 'Pages', hosting: 'page', entry: 'host.html', schemes: ['pages'], ...(hosts.length === 0 ? {} : { gateways: hosts.map((host) => ({ host, namespace: 'pages:' })) }) }) as Integration

  it('add no row to the install question and no grant to the record: they open nothing and grant nothing', async () => {
    const { made } = await installed(protocolWith('gateway.example.org', 'mirror.example.net'))
    expect(JSON.stringify(made.asked)).not.toContain('gateway.example.org')
    expect(made.asked[0]?.choices?.map((choice) => choice.message).join('\n') ?? '').not.toContain('Opens links to')
    const principal = integrationPrincipal(ORIGIN, 'pages') ?? ''
    expect(made.integrations.grants.get(principal)?.grants.map((grant) => grant.id)).not.toContain(GATEWAYS_GRANT_ID)
  })

  it('are never asked about by an update: a host the accepted declaration did not list, or the first list, adds no question', async () => {
    const { made, deps } = await installed(protocolWith('gateway.example.org'))
    const more = await updateTo(made, deps, protocolWith('gateway.example.org', 'other.example.org'))
    expect(more.asks).toBe(false)
    expect(more.items.flatMap((item) => item.grants.map((grant) => grant.id))).not.toContain(GATEWAYS_GRANT_ID)
    const first = await installed(protocolWith())
    expect((await updateTo(first.made, first.deps, protocolWith('gateway.example.org'))).asks).toBe(false)
  })
})
