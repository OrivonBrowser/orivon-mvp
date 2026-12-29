// test:changed reads src/main/integrations/ src/main/preinstalled/ src/integrations/ scripts/build/
// The nodes packet at a profile's first start when its nodes' hosts do not start the first time: the first pass leaves it refused for a passing reason that
// counts for nothing, the report carries the host's reason, and a later round adds it.
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import type { PairedNames } from '../../../integrations/package-name.js'
import { setProblemNoter } from '../../../main/diagnostics/problem-hook.js'
import type { NewProblem } from '../../../main/diagnostics/problem-notes.js'
import { conformanceStandIn } from '../../../main/dev/dev-integration-calls.js'
import { createInstallRunner } from '../../../main/integrations/install-runner.js'
import type { NodeHosting } from '../../../main/integrations/node-hosting.js'
import { createTurns } from '../../../main/integrations/turns.js'
import { ORIGIN, createRig, refusingNodes } from '../../../main/integrations/tests/install-rig.js'
import type { Rig, Site } from '../../../main/integrations/tests/install-rig.js'
import { createPreinstallRecord } from '../../../main/preinstalled/record.js'
import { retryPreinstalls, startPreinstalls } from '../../../main/preinstalled/start.js'
import { listedFrom } from '../../../main/preinstalled/tests/site-fixture.js'
import { BITCOIN_DECLARATION_ID, NODES_APP_ID, NODES_DECLARATIONS, NODES_NAME, NODES_SUMMARY, PRICES_DECLARATION_ID } from '../integration/declaration.js'
import { NODES_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PAIRED: PairedNames = (name, origin) => name === NODES_APP_ID && origin === ORIGIN

let files: Record<string, string | Uint8Array>
beforeAll(async () => {
  const [built] = await builtPackets(ROOT, { packets: [NODES_PACKET], sites: [] }) as [BuiltPacket]
  files = Object.fromEntries([...built.files].filter(([path]) => path !== MANIFEST_PATH).map(([path, content]) => [path.slice(1), content]))
}, 120_000)

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})
const rig = (site?: Partial<Site>): Rig => {
  const made = createRig({ ...(site === undefined ? {} : { site }), paired: PAIRED })
  rigs.push(made)
  return made
}
const served = () => ({ integrations: NODES_DECLARATIONS, files, manifest: { id: NODES_APP_ID, name: NODES_NAME, package: { summary: NODES_SUMMARY } } })
const rowsOf = (made: Rig) => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)

/** Hosts that do not start for the first `refused` starts, saying `reason`, and then start as the install's own test host does. */
function flaky (refused: number, reason: string): { readonly nodes: NodeHosting, readonly starts: () => number } {
  let starts = 0
  return { nodes: { start: async (start) => (starts++ < refused ? { ok: false, reason } : await refusingNodes.start(start)) }, starts: () => starts }
}

describe('the nodes packet when its nodes do not start at the first start', () => {
  async function firstStart (refused: number, reason: string) {
    const problems: NewProblem[] = []
    setProblemNoter((problem) => { problems.push(problem); return 'note' })
    const network = rig(served())
    const added = await createInstallRunner({ ...network.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(network.registry.view) }).install({ hintedUrl: `${ORIGIN}/` })
    expect(added).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID])
    const made = rig()
    const fake = flaky(refused, reason)
    const deps = { install: { ...made.deps, nodes: fake.nodes, invokeFor: conformanceStandIn(made.registry.view) }, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] }
    return { problems, made, fake, deps, first: await startPreinstalls(deps) }
  }

  it('leaves the packet refused for a reason that comes and goes, with the host\'s reason in the report and no try used up', async () => {
    const { problems, made, first } = await firstStart(1, 'the host of the node did not open: ERR_FAILED')
    expect(first).toEqual([{ origin: ORIGIN, outcome: 'refused-node-not-started' }])
    expect(rowsOf(made)).toEqual([])
    const record = createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(record.mayTry(ORIGIN)).toBe(true)
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:node-not-started'])
    expect(problems[0]?.detail).toBe(`${ORIGIN}: it does not count as one of its 3 tries, so it is tried again. Why: the host of the node did not open: ERR_FAILED`)
  })

  it('adds it in the background round that follows, after the wait, and then counts the one try that got through', async () => {
    const { made, fake, deps, first } = await firstStart(1, 'restarting')
    const waited: number[] = []
    const last = await retryPreinstalls(deps, first, [20_000, 60_000], async (ms) => { waited.push(ms) })
    expect(last).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(waited).toEqual([20_000])
    expect(rowsOf(made).length).toBeGreaterThan(0)
    expect(fake.starts()).toBeGreaterThan(1)
    const record = createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect(record.outcomeOf(ORIGIN)).toBe('installed')
    expect(record.triesOf(ORIGIN)).toBe(1)
  })

  it('tries again once for each wait it has, and then leaves the packet to the next start, with no try used up', async () => {
    const { made, deps, first } = await firstStart(1_000, 'restarting')
    const waited: number[] = []
    const last = await retryPreinstalls(deps, first, [20_000, 60_000, 300_000], async (ms) => { waited.push(ms) })
    expect(waited).toEqual([20_000, 60_000, 300_000])
    expect(last).toEqual([{ origin: ORIGIN, outcome: 'refused-node-not-started' }])
    const record = createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(record.mayTry(ORIGIN)).toBe(true)
  })

  it('waits for nothing when the first pass added the packet', async () => {
    const { deps, first } = await firstStart(0, 'unused')
    expect(first).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    const waited: number[] = []
    expect(await retryPreinstalls(deps, first, [20_000], async (ms) => { waited.push(ms) })).toEqual([])
    expect(waited).toEqual([])
  })
})
