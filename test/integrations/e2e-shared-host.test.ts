// Integrations hosted as `worker` (docs/architecture/integration-hosting.md, section A Worker of a shared page), in the running browser: two of one
// site answer from one renderer, a site of its own has another, one that loops for ever fails alone, a script reaches no network, storage or
// other Worker, and removing one leaves the other.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { SHARED_HOST_URL } from '../../src/main/integration-host/shared-wire.js'
import type { HostPoolReading } from '../../src/main/integration-host/host-pool.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { WORKER_NODE_ADDRESSES, WORKER_NODE_IDS, workerNodeSiteFiles } from '../apps/integrations/worker-nodes/site.mjs'
import { ETH, seam, seamRaw, toldBy } from './channel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Answer { ok: boolean, value?: unknown, code?: unknown }
interface HostFacts { pid: number, url: string }

const TEST_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 2 + 180_000

const ask = async (app: ElectronApplication, provider: string, fn: string, args: unknown[] = [], timeoutMs = 15_000): Promise<Answer> =>
  await seam<Answer>(app, 'routed', { code: ETH, fn, args, provider, timeoutMs })
/** The renderers of the pages that run Workers. */
const sharedPids = async (app: ElectronApplication): Promise<number[]> =>
  [...new Set((await seamRaw<HostFacts[]>(app, 'hosts')).filter((host) => host.url === SHARED_HOST_URL).map((host) => host.pid))]

it('integrations hosted as Workers share a renderer with their own site alone, fail alone, and reach nothing', async () => {
  await runPhase('shared-host', async (record) => {
    const rig: Rig = await startRig({ one: await withDeclaredTree(workerNodeSiteFiles()), other: await withDeclaredTree(workerNodeSiteFiles({ version: '1.0.1', appId: 'other.worker.node.example' })) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: {} })
      const running = app
      const before = await sharedPids(running)
      const added = async (): Promise<number[]> => (await sharedPids(running)).filter((pid) => !before.includes(pid))
      const origin = (key: string): string => `https://${rig.gateway.roots[key]!}.ipfs.orivon`
      const install = async (key: string, ids: readonly string[]): Promise<string[]> => {
        await devGrant(running, grantRequest(origin(key), manifestOf(`app.orivon.sharedhost.${key}`, `Worker site ${key}`)))
        const installed = await seam<{ outcome: string }>(running, 'install', `${origin(key)}/`, [...ids])
        record(`the site ${key} is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
        return ids.map((id) => integrationPrincipal(origin(key), id) ?? '')
      }
      const [first, second] = await install('one', WORKER_NODE_IDS) as [string, string]
      for (const principal of [first, second]) {
        const started = await seam<{ ok: boolean }>(running, 'start', principal)
        const answered = await ask(running, principal, 'chainId')
        record(`a Worker host of the first site starts and answers (${JSON.stringify({ started, answered })})`, started.ok && answered.ok)
      }
      const kinds = (await seam<HostPoolReading>(running, 'poolReading')).hosts.filter((host) => host.principal === first || host.principal === second).map((host) => host.kind)
      record(`the pool holds two Workers (${JSON.stringify(kinds)})`, kinds.length === 2 && kinds.every((kind) => kind === 'worker'))
      const together = await added()
      record(`two of one site answer from one renderer (${JSON.stringify(together)})`, together.length === 1)

      const [other] = await install('other', ['node']) as [string]
      await seam(running, 'start', other)
      record('the Worker of the other site answers', (await ask(running, other, 'chainId')).ok)
      const apart = await added()
      record(`one of another site has another process (${JSON.stringify(apart)})`, apart.length === 2)

      const reach = await ask(running, first, 'getBalance', [WORKER_NODE_ADDRESSES.reach, 'latest'])
      record(`fetch, IndexedDB and a nested Worker fail inside (${JSON.stringify(reach)})`, toldBy(reach.value) === 'nothing')

      const named = await ask(running, first, 'getBalance', [WORKER_NODE_ADDRESSES.left, 'latest'])
      // The names come by the console, which reaches the log after the answer.
      if (toldBy(named.value) !== 'nothing') await waitFor(() => mainOutput(running).includes('left inside: '), 10_000)
      record(`nothing of the platform is left inside but what is expected (${JSON.stringify(named.ok ? toldBy(named.value) : named)}: ${/left inside: [^\n]*/.exec(mainOutput(running))?.[0] ?? 'no line'})`, toldBy(named.value) === 'nothing')

      const spun = await ask(running, first, 'getBalance', [WORKER_NODE_ADDRESSES.spin, 'latest'], 5_000)
      record(`the one that loops fails (${JSON.stringify(spun)})`, !spun.ok)
      record('its sibling in the same process goes on answering', (await ask(running, second, 'chainId')).ok)

      await running.evaluate((_electron, id) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id) }, `${origin('one')}#node`)
      const removed = await waitFor(async () => !(await seam<string[]>(running, 'live')).includes(first), 30_000)
      record('the removed one has no host', removed)
      record('and the other still answers', (await ask(running, second, 'chainId')).ok)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_MS)
