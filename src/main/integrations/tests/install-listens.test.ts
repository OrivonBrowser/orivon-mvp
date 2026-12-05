import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add, removeIntegration } from '../../../integrations/registry-edit.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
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

  it.each([
    ['a port inside the range', '9105', 9105],
    ['a range that starts below it and ends inside it', '9000-9105', 9100],
    ['a range that starts inside it and ends above it', '9109-9200', 9109],
    ['a range that holds it whole', '9000-9200', 9100],
    ['its first port alone', '9100', 9100]
  ])('refuses %s, with nothing written and nobody asked, and names the first port both ranges hold', async (_what, range, port) => {
    const { made, run } = install([listening('demo', 'Demo listener', range)], [first])
    const refusal = refusalOf(await run())
    expect(refusal).toEqual({ code: 'listen-declaration', words: `Demo listener was not added. Its listener on port ${String(port)} is refused: another integration installed here holds that port.` })
    expect(heldOnly(made)).toEqual([`${OTHER_ORIGIN}#first`])
    expect(made.integrations.grants.list()).toEqual([])
    expect(made.asked).toEqual([])
  })

  it('says nothing of the other integration beyond that it holds the port: not its name, not its range', async () => {
    const { run } = install([listening('demo', 'Demo listener', '9105')], [first])
    const words = refusalOf(await run())?.words ?? ''
    expect(words).toContain('port 9105')
    expect(words).not.toContain('First listener')
    expect(words).not.toContain('9110')
    expect(words).not.toContain('9100')
  })

  it('refuses a listener on the other\'s network scope as on its local scope', async () => {
    const network = { type: 'name-resolution', id: 'net', name: 'Net listener', namespaces: ['.sol'], entry: 'resolver.html', capabilities: { net: { tcp: { listen: { network: ['9105'] } } } } } as Integration
    const { made, run } = install([listening('demo', 'Demo listener', '9105')], [network])
    expect(refusalOf(await run())?.code).toBe('listen-declaration')
    expect(heldOnly(made)).toEqual([`${OTHER_ORIGIN}#net`])
  })

  it('adds two integrations of one install that declare a port in common, as they are the pages of one package', async () => {
    const { made, run } = install([listening('one', 'One listener', '9300-9310'), listening('two', 'Two listener', '9310-9320')])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#one`, `${ORIGIN}#two`] })
    expect([...heldOnly(made)].sort()).toEqual([`${ORIGIN}#one`, `${ORIGIN}#two`])
  })

  it('still refuses an integration of another origin that declares a port the integrations of one origin share, and writes nothing', async () => {
    const shared = [listening('one', 'One listener', '9300-9310'), listening('two', 'Two listener', '9310-9320')]
    const { made, run } = install([listening('demo', 'Demo listener', '9310')], shared)
    expect(refusalOf(await run())).toEqual({ code: 'listen-declaration', words: 'Demo listener was not added. Its listener on port 9310 is refused: another integration installed here holds that port.' })
    expect([...heldOnly(made)].sort()).toEqual([`${OTHER_ORIGIN}#one`, `${OTHER_ORIGIN}#two`])
    expect(made.asked).toEqual([])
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

  it('holds a port for the integration that declared it first, and gives it up when that integration is removed', async () => {
    const { made, run } = install([listening('demo', 'Demo listener', '9105')], [first])
    expect(refusalOf(await run())?.code).toBe('listen-declaration')
    expect(made.integrations.change((rows) => removeIntegration(rows, `${OTHER_ORIGIN}#first`)).ok).toBe(true)
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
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

  it('refuses a new version that declares a port another installed integration holds, and keeps the installed one as it was', async () => {
    const declared = listening('demo', 'Demo listener', '9105')
    const { made, deps, hosts, planned, relaunch } = await setUp(declared, [listening('first', 'First listener', '9200-9210')])
    made.serve({ version: '1.0.1', integrations: [listening('demo', 'Demo listener', '9105', '9205')], files: FILES })
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, await planned(), new Map(), ORIGIN)
    expect(applied).toMatchObject({ ok: false, refusal: { code: 'listen-declaration', words: 'Demo listener was not updated, so nothing of this site was. Its listener on port 9205 is refused: another integration installed here holds that port.' } })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toEqual(declared)
  })
})
