import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { add, removeIntegration } from '../../../integrations/registry-edit.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { declaredListens } from '../../verifier/page-node.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { applyUpdate } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, installed } from './support.js'

const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

/** A page integration that declares the loopback ports it listens on; its type does not matter to the check. */
const listening = (id: string, name: string, ...ranges: readonly string[]): Integration =>
  ({ type: 'name-resolution', id, name, namespaces: ['.sol'], entry: 'resolver.html', capabilities: { net: { tcp: { listen: { local: [...ranges] } } } } }) as Integration

/** A site that offers `integrations`, with `held` installed beforehand for another site, and a runner that can reach a page. */
function install (integrations: readonly Integration[], held: readonly Integration[] = []): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations, files: FILES } })
  rigs.push(made)
  for (const declaration of held) expect(made.integrations.change((rows) => add(rows, installed(declaration, '.sol', OTHER_ORIGIN))).ok).toBe(true)
  const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const refusalOf = (result: InstallRunResult): { readonly code: string, readonly words: string } | undefined => {
  const first = result.outcome === 'refused' ? result.refusals[0] : undefined
  return first === undefined ? undefined : { code: first.code, words: first.words }
}

const heldOnly = (made: Rig): readonly string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)

describe('adding an integration that declares ports its page listens on', () => {
  const first = listening('first', 'First listener', '9100-9110')
  const FIRST = integrationPrincipal(OTHER_ORIGIN, 'first') ?? ''
  const DEMO = integrationPrincipal(ORIGIN, 'demo') ?? ''

  it.each([
    ['a port inside the range', '9105', [{ principal: DEMO, lo: 9105, hi: 9105 }]],
    ['its first port alone', '9100', [{ principal: DEMO, lo: 9100, hi: 9100 }]],
    ['a range that starts below it and ends inside it', '9000-9105', []],
    ['a range that starts inside it and ends above it', '9109-9200', []],
    ['a range that holds it whole', '9000-9200', []]
  ])('adds %s, with the person asked as for any other and both rows held: a range of at most sixteen ports is read whole for both, a wider one holds only what its page listens on', async (_what, range, demoHolds) => {
    const { made, run } = install([listening('demo', 'Demo listener', range)], [first])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect([...heldOnly(made)].sort()).toEqual([`${OTHER_ORIGIN}#first`, `${ORIGIN}#demo`].sort())
    expect(made.asked).not.toEqual([])
    expect(declaredListens(made.integrations.entries())).toEqual([{ principal: FIRST, lo: 9100, hi: 9110 }, ...demoHolds])
  })

  it('adds a listener on the other\'s network scope as on its local scope', async () => {
    const network = { type: 'name-resolution', id: 'net', name: 'Net listener', namespaces: ['.sol'], entry: 'resolver.html', capabilities: { net: { tcp: { listen: { network: ['9105'] } } } } } as Integration
    const { made, run } = install([listening('demo', 'Demo listener', '9105')], [network])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect([...heldOnly(made)].sort()).toEqual([`${OTHER_ORIGIN}#net`, `${ORIGIN}#demo`].sort())
  })

  it('adds two integrations of one install that declare a port in common, as they are the pages of one package', async () => {
    const { made, run } = install([listening('one', 'One listener', '9300-9310'), listening('two', 'Two listener', '9310-9320')])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#one`, `${ORIGIN}#two`] })
    expect([...heldOnly(made)].sort()).toEqual([`${ORIGIN}#one`, `${ORIGIN}#two`])
  })

  it('adds an integration of another origin that declares a port the integrations of one origin share', async () => {
    const shared = [listening('one', 'One listener', '9300-9310'), listening('two', 'Two listener', '9310-9320')]
    const { made, run } = install([listening('demo', 'Demo listener', '9310')], shared)
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect([...heldOnly(made)].sort()).toEqual([`${OTHER_ORIGIN}#one`, `${OTHER_ORIGIN}#two`, `${ORIGIN}#demo`].sort())
  })

  it('adds one whose ports overlap nobody\'s, next to a held range or far from it, and one that declares none', async () => {
    for (const range of ['9099', '9111', '9000-9099', '9111-9200', '24451']) {
      const { made, run } = install([listening('demo', 'Demo listener', range)], [first])
      expect(await run(), range).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
      expect([...heldOnly(made)].sort()).toEqual([`${OTHER_ORIGIN}#first`, `${ORIGIN}#demo`].sort())
    }
    const none = install([{ type: 'name-resolution', id: 'demo', name: 'Demo', namespaces: ['.sol'], entry: 'resolver.html' } as Integration], [first])
    expect(await none.run()).toMatchObject({ outcome: 'installed' })
  })

  it('reads the ranges of both integrations whole while neither listens, and gives a port to the one that listens on it, the rest of the other\'s range staying its own', async () => {
    const { made, run } = install([listening('demo', 'Demo listener', '9105-9120')], [first])
    expect(await run()).toMatchObject({ outcome: 'installed' })
    const entries = made.integrations.entries()
    const heldBy = (listensNow: Readonly<Record<string, readonly number[]>>): ReturnType<typeof declaredListens> => declaredListens(entries, (principal) => new Set(listensNow[principal] ?? []))
    expect(heldBy({})).toEqual([{ principal: FIRST, lo: 9100, hi: 9110 }, { principal: DEMO, lo: 9105, hi: 9120 }])
    expect(heldBy({ [DEMO]: [9107] })).toEqual([{ principal: FIRST, lo: 9100, hi: 9106 }, { principal: FIRST, lo: 9108, hi: 9110 }, { principal: DEMO, lo: 9105, hi: 9120 }])
    expect(heldBy({ [FIRST]: [9107] })).toEqual([{ principal: FIRST, lo: 9100, hi: 9110 }, { principal: DEMO, lo: 9105, hi: 9106 }, { principal: DEMO, lo: 9108, hi: 9120 }])
  })

  it('leaves the other integration its whole range when the one it overlaps is removed', async () => {
    const { made, run } = install([listening('demo', 'Demo listener', '9105')], [first])
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.change((rows) => removeIntegration(rows, `${OTHER_ORIGIN}#first`)).ok).toBe(true)
    expect(declaredListens(made.integrations.entries())).toEqual([{ principal: DEMO, lo: 9105, hi: 9105 }])
  })
})

describe('updating an integration that declares ports its page listens on', () => {
  async function setUp (declared: Integration, held: readonly Integration[] = []) {
    const made = createRig({ site: { integrations: [declared], files: FILES } })
    rigs.push(made)
    for (const declaration of held) expect(made.integrations.change((rows) => add(rows, installed(declaration, '.sol', OTHER_ORIGIN))).ok).toBe(true)
    const deps = { ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }
    expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const hosts = { sleep: vi.fn(async () => {}), end: vi.fn(async () => {}) }
    const planned = async (): Promise<ReturnType<typeof planUpdate>> => {
      const offered = await buildInstallPlan({ ...deps }, { hintedUrl: ORIGIN })
      if (!offered.ok) throw new Error(offered.refusal.words)
      return planUpdate({ ...deps }, installedOf(made.integrations.entries(), ORIGIN), offered.plan)
    }
    return { made, deps, hosts, planned, relaunch: vi.fn(async () => {}) }
  }

  it('keeps the ports the integration declared: a new version that declares them again is not refused', async () => {
    const declared = listening('demo', 'Demo listener', '9105')
    const { made, deps, hosts, planned, relaunch } = await setUp(declared)
    made.serve({ version: '1.0.1', integrations: [declared], files: { 'resolver.html': '<!doctype html><title>two</title>' } })
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, await planned(), new Map(), ORIGIN)
    expect(applied.ok).toBe(true)
  })

  it('does not refuse a new version that declares a port another installed integration holds: it is read as it is for an install, and the other integration keeps its range', async () => {
    const declared = listening('demo', 'Demo listener', '9105')
    const { made, deps, hosts, planned, relaunch } = await setUp(declared, [listening('first', 'First listener', '9200-9210')])
    made.serve({ version: '1.0.1', integrations: [listening('demo', 'Demo listener', '9105', '9205')], files: FILES })
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, await planned(), new Map(), ORIGIN)
    expect(applied).not.toMatchObject({ ok: false, refusal: { code: expect.stringMatching(/^listen/) } })
    expect(applied.ok).toBe(true)
    expect(declaredListens(made.integrations.entries()).filter((range) => range.principal === integrationPrincipal(OTHER_ORIGIN, 'first'))).toEqual([{ principal: integrationPrincipal(OTHER_ORIGIN, 'first'), lo: 9200, hi: 9210 }])
  })
})
