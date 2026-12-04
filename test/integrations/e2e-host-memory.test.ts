// What each kind of integration host costs in memory, measured on Linux from /proc: the proportional set size (PSS) of every process
// of the running browser, grouped by Electron process type, with the integration hosts named. It is a measurement and not a check: no
// figure is compared with anything, and each scene only asserts that it reached the number of hosts it meant to. The scenes:
//   - page hosts: no host, then one to as many page-hosted network nodes as the on-demand budget holds, plus one, each installed,
//     started and called once (the last one past the budget, which puts the least recently used host to sleep);
//   - component hosts: the same for network nodes that are WebAssembly components (a document and a Worker in it each);
//   - one origin: two declarations of one site (the shape of a package that offers two nodes), each started and called once: two
//     hosts, so two renderers, in the one origin;
//   - background hosts: as many page nodes that ask for Background execution as the background budget holds, plus one, started with
//     the browser (the one past the budget is refused, and no host is put to sleep for it);
//   - the processes core runs beside the hosts (the verifier host, the decoder host, Electron's own utility processes) and the
//     IPFS node started offline, as the shell starts it.
// Each scene is read twice: a few seconds after its calls settle, and a minute later with nothing asked, and carries what the pool
// itself counted for its hosts (`pool`: the cost of each kind and the sum of each pool) beside the memory read from /proc.
//
// Opt-in, reported as skipped with the reason in its name otherwise. It reads /proc, so it runs on Linux only. The figures go to
// qa-artifacts/host-memory.json.
//   ORIVON_HOST_MEMORY=1   run it
//   ORIVON_HOST_MEMORY_IDLE_MS   the idle wait of each scene, 60000 by default; the figures to report come from the default
//
//   node scripts/build/build-e2e.mjs && ORIVON_HOST_MEMORY=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-host-memory.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { availableParallelism, cpus, release, tmpdir, totalmem } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { pssKbFromRollup } from '../../scripts/qa/perf-probe.mjs'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { BITCOIN_CODE, BITCOIN_DECLARATION_ID, ETH_PRICE_CODE, NODES_ORIGIN, PRICES_DECLARATION_ID } from '../../src/packages/nodes/integration/declaration.js'
import { THORCHAIN_ORIGIN, THORNODE_CODE, THORNODE_DECLARATION_ID } from '../../src/packages/thorchain/integration/declaration.js'
import { hostPartition } from '../../src/main/integration-host/host-partition.js'
import { BACKGROUND_BUDGET_MB, HOST_COST_MB, ON_DEMAND_BUDGET_MB } from '../../src/main/integration-host/host-pool.js'
import type { HostPoolReading } from '../../src/main/integration-host/host-pool.js'
import { routingOptions } from '../../src/protocols/ipfs-node/protocol.js'
import { assertNoElectronSurvivors, closeElectron, collectProcessTree } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { ESPLORA_NAMES, startEsploraNames } from '../support/esplora-fixture.js'
import { THORCHAIN_NAMES, startThorchainNames } from '../support/devnets/thorchain-mock.js'
import { serverIdentity } from '../support/integration-servers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { COMPONENT_NODE_CODE, COMPONENT_NODE_SITE, componentNodeIntegrations, componentNodeSiteFiles } from '../apps/integrations/component-node/site.mjs'
import { ETH, lifetimes, nodeSiteFiles } from './lifetime-support.js'
import { seam } from './channel-support.js'

const NOT_RUN = process.platform !== 'linux'
  ? 'it reads /proc, so it runs on Linux only'
  : process.env['ORIVON_HOST_MEMORY'] === '1' ? undefined : 'set ORIVON_HOST_MEMORY=1 to measure the memory of each kind of integration host'
const test = NOT_RUN === undefined ? it : it.skip
const title = (name: string): string => NOT_RUN === undefined ? name : `skipped: ${NOT_RUN}: ${name}`

afterAll(async () => {
  if (NOT_RUN === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A few seconds after the last call, so what the call started has finished starting. */
const SETTLE_MS = 5_000
/** Nothing asked for this long, so the cost of a host that stays up is read apart from the cost of starting it. `ORIVON_HOST_MEMORY_IDLE_MS` shortens it for a trial run of the spec itself. */
const IDLE_MS = Number(process.env['ORIVON_HOST_MEMORY_IDLE_MS'] ?? '60000')
/** How many hosts of a cost a pool's budget holds at once. */
const fits = (budgetMb: number, costMb: number): number => Math.floor(budgetMb / costMb)
/** One more host than the budget holds, so that the last one has to make room (the on-demand pool) or is refused (the background pool). */
const pastIt = (holds: number): number[] => Array.from({ length: holds + 1 }, (_, at) => at + 1)
const PAGE_FIT = fits(ON_DEMAND_BUDGET_MB, HOST_COST_MB.page)
const COMPONENT_FIT = fits(ON_DEMAND_BUDGET_MB, HOST_COST_MB.component)
const BACKGROUND_FIT = fits(BACKGROUND_BUDGET_MB, HOST_COST_MB.page)
const PAGE_INDEXES = pastIt(PAGE_FIT)
const COMPONENT_INDEXES = pastIt(COMPONENT_FIT)
const BACKGROUND_INDEXES = pastIt(BACKGROUND_FIT)
const SCENE_TEST_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + (Math.max(PAGE_FIT, COMPONENT_FIT) + 3) * (SETTLE_MS + IDLE_MS + 60_000) + BACKGROUND_INDEXES.length * 20_000 + 300_000
const OUT = resolve('qa-artifacts', 'host-memory.json')

interface Counted { count: number, pssMb: number }
interface Reading {
  pid: number
  /** The Electron process type (`Browser`, `Tab`, `GPU`, `Utility`, `Zygote`), or `other` for a process the app reports no metric for. */
  type: string
  /** A utility process's service name. */
  name: string
  /** What the process is started as: its `--type`, or the program's name for one with none (the main process, the helpers Electron reports no metric for). */
  command: string
  pssMb: number
  /** The addresses of the web contents this process renders, the integration hosts among them named. */
  views: string[]
}
interface Snapshot {
  totalPssMb: number
  processCount: number
  byType: Record<string, Counted>
  utilities: Record<string, Counted>
  processes: Reading[]
  /** The hosts the pool holds live, by the name this spec gave each. */
  live: string[]
  /** For a component host, the Workers it has started. */
  workers: Record<string, number>
  /** What the pool counted for its hosts: each pool's sum of the costs it holds, the budget it is held to and the hosts in it by kind. */
  pool: Record<string, { usedMb: number, budgetMb: number, hosts: string[] }>
}
interface Scene {
  group: string
  scene: string
  hosts: number
  settled: Snapshot
  idle60: Snapshot
  notes: Record<string, unknown>
}

const results: { machine: Record<string, unknown>, scenes: Scene[] } = { machine: {}, scenes: [] }

function flush (): void {
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, `${JSON.stringify(results, null, 2)}\n`)
}

/** What the spec calls each host: by principal, to say which are live, and by session, to say which process carries which. */
class Names {
  readonly principals = new Map<string, string>()
  readonly sessions = new Map<string, string>()
  readonly component: boolean

  constructor (component = false) { this.component = component }

  add (origin: string, declarationId: string, label: string): string {
    const principal = integrationPrincipal(origin, declarationId) ?? ''
    this.principals.set(principal, label)
    this.sessions.set((hostPartition(origin, declarationId) ?? '').replace(/^persist:/, ''), label)
    return principal
  }

  sessionOf (storagePath: string | null): string | undefined {
    return [...this.sessions].find(([session]) => session !== '' && storagePath?.endsWith(session) === true)?.[1]
  }
}

const readOr = (path: string): string => {
  try { return readFileSync(path, 'utf8') } catch { return '' }
}
const megabytes = (kb: number): number => Math.round(kb / 102.4) / 10
/** A child process rewrites its own command line into one string of words, so the line is split on spaces as well as on the separator between arguments. */
const commandOf = (pid: number): string => {
  const words = readOr(`/proc/${String(pid)}/cmdline`).split(/[\0 ]/)
  return words.find((word) => word.startsWith('--type='))?.slice('--type='.length) ?? basename(words[0] ?? '')
}
const add = (into: Record<string, Counted>, key: string, pssMb: number): void => {
  const held = into[key] ?? { count: 0, pssMb: 0 }
  into[key] = { count: held.count + 1, pssMb: Math.round((held.pssMb + pssMb) * 10) / 10 }
}

interface HostFacts { pid: number, url: string, storagePath: string | null }

/** Every process of the browser's tree with its PSS, the type Electron reports for it and the web contents it renders. */
async function snapshot (app: ElectronApplication, names: Names): Promise<Snapshot> {
  const root = app.process().pid
  const pids = [...new Set([...(root === undefined ? [] : [root]), ...await collectProcessTree(root)])]
  const facts = await app.evaluate(({ app: electron, webContents }) => ({
    metrics: electron.getAppMetrics().map((metric) => ({ pid: metric.pid, type: metric.type, name: metric.name !== undefined && metric.name !== '' ? metric.name : metric.serviceName ?? '' })),
    views: webContents.getAllWebContents().flatMap((contents) => {
      try { return [{ pid: contents.getOSProcessId(), url: contents.getURL().slice(0, 90) }] } catch { return [] }
    })
  }))
  const hosts = await seam<HostFacts[]>(app, 'hosts').catch(() => [] as HostFacts[])
  const hostLabel = (host: HostFacts): string => `host ${names.sessionOf(host.storagePath) ?? host.url}`
  const processes: Reading[] = pids.map((pid) => {
    const metric = facts.metrics.find((candidate) => candidate.pid === pid)
    const carried = hosts.filter((host) => host.pid === pid)
    const views = facts.views.filter((view) => view.pid === pid && !carried.some((host) => host.url.startsWith(view.url))).map((view) => view.url)
    return {
      pid,
      type: pid === root ? 'Browser' : metric?.type ?? 'other',
      name: metric?.name ?? '',
      command: commandOf(pid),
      pssMb: megabytes(pssKbFromRollup(readOr(`/proc/${String(pid)}/smaps_rollup`))),
      views: [...carried.map(hostLabel), ...views]
    }
  }).sort((a, b) => b.pssMb - a.pssMb)
  const byType: Record<string, Counted> = {}
  const utilities: Record<string, Counted> = {}
  for (const reading of processes) {
    add(byType, reading.type, reading.pssMb)
    if (reading.type === 'Utility') add(utilities, reading.name === '' ? 'unnamed' : reading.name, reading.pssMb)
  }
  const live = (await seam<string[]>(app, 'live').catch(() => [] as string[])).map((principal) => names.principals.get(principal) ?? principal)
  const workers: Record<string, number> = {}
  if (names.component) {
    for (const [principal, label] of names.principals) {
      const count = await seam<number>(app, 'componentWorkers', principal).catch(() => 0)
      if (count > 0) workers[label] = count
    }
  }
  const counted = await seam<HostPoolReading>(app, 'poolReading').catch(() => undefined)
  const pool = Object.fromEntries(Object.entries(counted?.pools ?? {}).map(([name, held]) => [name, { usedMb: held.usedMb, budgetMb: held.budgetMb, hosts: held.hosts.map((host) => `${names.principals.get(host.principal) ?? host.principal}: ${host.kind} ${String(host.costMb)} MB`) }]))
  return {
    totalPssMb: Math.round(processes.reduce((sum, reading) => sum + reading.pssMb, 0) * 10) / 10,
    processCount: processes.length,
    byType,
    utilities,
    processes,
    live: live.sort(),
    workers,
    pool
  }
}

/** Reads the scene a few seconds after its calls, then a minute later, writes both and says what it saw. */
async function scene (app: ElectronApplication, group: string, label: string, hosts: number, names: Names, notes: Record<string, unknown> = {}): Promise<Scene> {
  await delay(SETTLE_MS)
  const settled = await snapshot(app, names)
  await delay(IDLE_MS)
  const idle60 = await snapshot(app, names)
  const found: Scene = { group, scene: label, hosts, settled, idle60, notes }
  results.scenes.push(found)
  flush()
  const types = (read: Snapshot): string => Object.entries(read.byType).map(([type, held]) => `${type} ${String(held.count)}x ${String(held.pssMb)}`).join(', ')
  console.log(`[host-memory] ${group} / ${label}: ${String(settled.totalPssMb)} MB settled (${types(settled)}), ${String(idle60.totalPssMb)} MB a minute later; live ${JSON.stringify(idle60.live)}`)
  return found
}

async function recordMachine (app: ElectronApplication): Promise<void> {
  const versions = await app.evaluate(() => ({ electron: process.versions.electron, chrome: process.versions.chrome }))
  results.machine = {
    cores: cpus().length,
    /** What the run was allowed to use, which a CPU limit on the process lowers below `cores`. */
    availableParallelism: availableParallelism(),
    cpu: cpus()[0]?.model ?? '',
    totalRamMb: Math.round(totalmem() / 1048576),
    kernel: release(),
    platform: process.platform,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    ...versions,
    settleMs: SETTLE_MS,
    idleMs: IDLE_MS,
    budgetsMb: { onDemand: ON_DEMAND_BUDGET_MB, background: BACKGROUND_BUDGET_MB },
    costsMb: HOST_COST_MB
  }
  flush()
}

interface Installed { outcome: string }
interface Answer { ok: boolean, value?: unknown, code?: unknown }

/** The browser, closed with its rig whatever `run` does. */
async function withRig (sites: Record<string, Record<string, string | Uint8Array>>, launch: (rig: Rig) => Promise<ElectronApplication>, run: (app: ElectronApplication, rig: Rig) => Promise<void>): Promise<void> {
  const rig = await startRig(sites, {})
  let app: ElectronApplication | undefined
  try {
    app = await launch(rig)
    await run(app, rig)
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
  }
}

/** A page node of the shared fixture with its own package name, so that every copy installs beside the others. */
const pageSite = async (index: number, background: boolean): Promise<Record<string, string>> => await withDeclaredTree(nodeSiteFiles(background, `1.0.${String(index)}`, `host.memory.node${String(index)}.example`))
const originOf = (rig: Rig, key: string): string => `https://${rig.gateway.roots[key]!}.ipfs.orivon`

test(title('page-hosted network nodes: none, then one to the on-demand budget and one past it, each installed, started and called once'), async () => {
  await runPhase('host-memory-page', async (record) => {
    const sites = Object.fromEntries(await Promise.all(PAGE_INDEXES.map(async (index) => [`n${String(index)}`, await pageSite(index, false)])))
    await withRig(sites, async (rig) => await launchPhase(rig, { names: {} }), async (app, rig) => {
      await recordMachine(app)
      const names = new Names()
      await scene(app, 'page-hosts', 'no integration host', 0, names)
      for (const index of PAGE_INDEXES) {
        const origin = originOf(rig, `n${String(index)}`)
        const before = await seam<string[]>(app, 'live')
        const principal = names.add(origin, 'node', `page node ${String(index)}`)
        await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.hostmemory.node${String(index)}`, `Node site ${String(index)}`)))
        const installed = await seam<Installed>(app, 'install', `${origin}/`, ['node'])
        const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
        const answered = await seam<Answer>(app, 'routed', { code: ETH, fn: 'chainId', args: [], provider: principal, timeoutMs: 15_000 })
        const live = await seam<string[]>(app, 'live')
        const expected = Math.min(index, PAGE_FIT)
        record(`page node ${String(index)} is installed, started and answers (${JSON.stringify({ installed, started, answered })})`, installed.outcome === 'installed' && started.ok && answered.ok)
        const found = await scene(app, 'page-hosts', `${String(index)} page host${index === 1 ? '' : 's'} installed and called once`, expected, names, {
          put_to_sleep: before.filter((held) => !live.includes(held)).map((held) => names.principals.get(held) ?? held),
          refused: started.ok ? undefined : started
        })
        record(`${String(index)} page nodes asked for: ${String(expected)} hosts live a minute later (${JSON.stringify(found.idle60.live)})`, found.idle60.live.length === expected && found.idle60.live.includes(names.principals.get(principal) ?? ''))
      }
    })
  })
}, SCENE_TEST_MS)

test(title('component network nodes: none, then one to the on-demand budget and one past it, each started and called once'), async () => {
  await runPhase('host-memory-component', async (record) => {
    const origin = `https://${COMPONENT_NODE_SITE}`
    const [standard, node] = componentNodeIntegrations()
    const nodes = COMPONENT_INDEXES.map((index) => ({ ...node, id: `calc-net-${String(index)}`, name: `Calculator node ${String(index)}` }))
    const files = componentNodeSiteFiles({ integrations: [standard!, ...nodes] })
    await withRig({ site: await withDeclaredTree(files) }, async (rig) => await launchPhase(rig, { names: { [COMPONENT_NODE_SITE]: 'site' } }), async (app) => {
      await recordMachine(app)
      const names = new Names(true)
      await scene(app, 'component-hosts', 'no integration host', 0, names)
      const installed = await seam<Installed>(app, 'install', `${origin}/`)
      record(`the site with ${String(COMPONENT_INDEXES.length)} component nodes is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      for (const index of COMPONENT_INDEXES) {
        const before = await seam<string[]>(app, 'live')
        const principal = names.add(origin, `calc-net-${String(index)}`, `component node ${String(index)}`)
        const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
        const answered = await seam<Answer>(app, 'callProvided', principal, COMPONENT_NODE_CODE, 'add', [2, 40], 15_000)
        const live = await seam<string[]>(app, 'live')
        const expected = Math.min(index, COMPONENT_FIT)
        record(`component node ${String(index)} is started and answers (${JSON.stringify({ started, answered })})`, started.ok && answered.ok && answered.value === 42)
        const found = await scene(app, 'component-hosts', `${String(index)} component host${index === 1 ? '' : 's'} started and called once`, expected, names, {
          put_to_sleep: before.filter((held) => !live.includes(held)).map((held) => names.principals.get(held) ?? held),
          refused: started.ok ? undefined : started
        })
        record(`${String(index)} component nodes asked for: ${String(expected)} hosts live a minute later (${JSON.stringify(found.idle60.live)})`, found.idle60.live.length === expected && found.idle60.live.includes(names.principals.get(principal) ?? ''))
      }
    })
  })
}, SCENE_TEST_MS)

/** The files of a site whose one network node is declared twice, as a package that offers two nodes declares them: two hosts of one origin. */
async function twoDeclarations (): Promise<Record<string, string>> {
  const files = await pageSite(1000, false)
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: Array<Record<string, unknown>> }
  const node = manifest.integrations.find((declaration) => declaration['id'] === 'node') as Record<string, unknown>
  manifest.integrations.push({ ...node, id: 'node-second', name: 'Second chain node' })
  return await withDeclaredTree({ ...files, '.well-known/orivon.json': JSON.stringify(manifest) })
}

test(title('two declarations of one origin: two page hosts started and called once, the shape of a package that offers two nodes'), async () => {
  await runPhase('host-memory-one-origin', async (record) => {
    await withRig({ site: await twoDeclarations() }, async (rig) => await launchPhase(rig, { names: {} }), async (app, rig) => {
      await recordMachine(app)
      const names = new Names()
      await scene(app, 'one-origin', 'no integration host', 0, names)
      const origin = originOf(rig, 'site')
      await devGrant(app, grantRequest(origin, manifestOf('app.orivon.hostmemory.oneorigin', 'Two nodes site')))
      const installed = await seam<Installed>(app, 'install', `${origin}/`, ['node', 'node-second'])
      record(`the site with two declarations is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      for (const [index, id] of ['node', 'node-second'].entries()) {
        const principal = names.add(origin, id, `declaration ${String(index + 1)}`)
        const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
        const answered = await seam<Answer>(app, 'routed', { code: ETH, fn: 'chainId', args: [], provider: principal, timeoutMs: 15_000 })
        record(`declaration ${String(index + 1)} of the origin is started and answers (${JSON.stringify({ started, answered })})`, started.ok && answered.ok)
        const found = await scene(app, 'one-origin', `${String(index + 1)} declaration${index === 0 ? '' : 's'} of one origin started and called once`, index + 1, names)
        record(`${String(index + 1)} declarations asked for: ${String(index + 1)} hosts live a minute later (${JSON.stringify(found.idle60.live)})`, found.idle60.live.length === index + 1)
        const carried = found.idle60.processes.filter((reading) => reading.views.some((view) => view.startsWith('host ')))
        found.notes['host_processes'] = carried.map((reading) => ({ pssMb: reading.pssMb, views: reading.views }))
        record(`each of the ${String(index + 1)} hosts of the origin has a renderer process of its own (${String(carried.length)} carry them)`, carried.length === index + 1)
      }
    })
  })
}, SCENE_TEST_MS)

test(title('the browser\'s own nodes: the Bitcoin node, the prices node and the THORChain node, three declarations of two origins that come with the browser, each started and called once'), async () => {
  await runPhase('host-memory-own-nodes', async (record) => {
    // One certificate for the names of every fixture, so one launch reaches all of them (`ORIVON_TEST_INTEGRATION_SERVERS`).
    const identity = serverIdentity([...ESPLORA_NAMES, ...THORCHAIN_NAMES])
    const esplora = await startEsploraNames({ identity })
    const thorchain = await startThorchainNames({ identity })
    try {
      const env = identity.env({ ...esplora.servers, ...thorchain.servers })
      await withRig({}, async (rig) => await launchPhase(rig, { names: {}, env }), async (app) => {
        const names = new Names()
        await scene(app, 'own-nodes', 'no integration host', 0, names)
        const calls = [
          { origin: NODES_ORIGIN, id: BITCOIN_DECLARATION_ID, label: 'the Bitcoin node', call: { code: BITCOIN_CODE, fn: 'getBlockHeight', args: [] } },
          { origin: NODES_ORIGIN, id: PRICES_DECLARATION_ID, label: 'the prices node', call: { code: ETH_PRICE_CODE, fn: 'price', args: ['USD'] } },
          { origin: THORCHAIN_ORIGIN, id: THORNODE_DECLARATION_ID, label: 'the THORChain node', call: { code: THORNODE_CODE, fn: 'inboundAddresses', args: [] } }
        ]
        for (const [index, { origin, id, label, call }] of calls.entries()) {
          const principal = names.add(origin, id, label)
          const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
          // The prices node reads through an Ethereum node this run does not give it, so only the Bitcoin node's and the THORChain node's answer is asked for: the price call starts the host and may be refused.
          const answered = await seam<Answer>(app, 'routed', { ...call, provider: principal, timeoutMs: 15_000 })
          record(`${label} is started (${JSON.stringify({ started, answered })})`, started.ok && (id !== BITCOIN_DECLARATION_ID || answered.ok) && (id !== THORNODE_DECLARATION_ID || answered.ok))
          const found = await scene(app, 'own-nodes', `${String(index + 1)} of the browser's own nodes started and called once`, index + 1, names)
          record(`${String(index + 1)} hosts live a minute later (${JSON.stringify(found.idle60.live)})`, found.idle60.live.length === index + 1)
          const carried = found.idle60.processes.filter((reading) => reading.views.some((view) => view.startsWith('host ')))
          found.notes['host_processes'] = carried.map((reading) => ({ pssMb: reading.pssMb, views: reading.views }))
        }
      })
    } finally {
      await thorchain.close()
      await esplora.close()
      identity.close()
    }
  })
}, SCENE_TEST_MS)

test(title('background page nodes: the one past the background budget is refused at the browser\'s start and nothing is put to sleep for it'), async () => {
  await runPhase('host-memory-background', async (record) => {
    const sites = Object.fromEntries(await Promise.all(BACKGROUND_INDEXES.map(async (index) => [`b${String(index)}`, await pageSite(index + 2000, true)])))
    const rig = await startRig(sites, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: {} })
      const kept = profileOf(app)
      const names = new Names()
      const principals: string[] = []
      for (const index of BACKGROUND_INDEXES) {
        const origin = originOf(rig, `b${String(index)}`)
        principals.push(names.add(origin, 'node', `background node ${String(index)}`))
        await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.hostmemory.background${String(index)}`, `Background node site ${String(index)}`)))
        const installed = await seam<Installed>(app, 'install', `${origin}/`, ['node'])
        record(`background node ${String(index)} is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      }
      await closeElectron(app, { keepProfile: true })
      app = await launchPhase(rig, { names: {}, reuse: kept })
      const running = app
      await recordMachine(running)
      const reachedBudget = await waitFor(async () => (await seam<string[]>(running, 'live')).length >= BACKGROUND_FIT, 120_000)
      record(`the browser starts ${String(BACKGROUND_FIT)} background hosts by itself`, reachedBudget)
      const found = await scene(running, 'background-hosts', `${String(BACKGROUND_INDEXES.length)} background page nodes, started with the browser`, BACKGROUND_FIT, names, {
        lifetimes: (await lifetimes(running)).map((facts) => ({ node: names.principals.get(facts.principal) ?? facts.principal, state: facts.state, failing: facts.failing, skipped: facts.skipped }))
      })
      record(`${String(BACKGROUND_FIT)} hosts are live a minute later, the one past the budget still refused (${JSON.stringify(found.idle60.live)})`, found.idle60.live.length === BACKGROUND_FIT)
      const asked = await seam<{ ok: boolean, reason?: string, detail?: string, pool?: string }>(running, 'start', principals[BACKGROUND_INDEXES.length - 1] ?? '')
      found.notes['start_of_the_one_past_the_budget'] = asked
      flush()
      record(`asking for the host of the one past the budget is refused for room in the background pool (${JSON.stringify(asked)})`, !asked.ok && asked.reason === 'at-capacity' && asked.pool === 'background')
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, SCENE_TEST_MS)

async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const port = (server.address() as { port: number }).port
  await new Promise<void>((done) => { server.close(() => { done() }) })
  return port
}

const IPFS_FILES = (name: string): string => resolve('resources', 'ipfs-node', name)
const ipfsNodeFetched = existsSync(IPFS_FILES('ipfs-node.json')) && existsSync(IPFS_FILES('ipfs-node.js'))

test(title('the processes core runs beside the hosts, and the IPFS node started offline'), async () => {
  await runPhase('host-memory-utility', async (record) => {
    await withRig({}, async (rig) => await launchPhase(rig, { names: {} }), async (app) => {
      await recordMachine(app)
      const names = new Names()
      const base = await scene(app, 'utility-processes', 'the browser at rest, no integration host', 0, names)
      const verifier = Object.keys(base.idle60.utilities).filter((name) => name.includes('verifier'))
      record(`the verifier host is among the utility processes (${JSON.stringify(Object.keys(base.idle60.utilities))})`, verifier.length > 0)
      if (!ipfsNodeFetched) {
        results.scenes[results.scenes.length - 1]!.notes['ipfs_node'] = 'the node\'s files were not fetched into resources/ipfs-node, so it was not started'
        flush()
        return
      }
      const manifest = JSON.parse(readFileSync(IPFS_FILES('ipfs-node.json'), 'utf8')) as { name: string, files: unknown }
      const data = await mkdtemp(join(tmpdir(), 'orivon-host-memory-ipfs-'))
      try {
        const run = await app.evaluate(async ({ utilityProcess }, arg) => {
          const started = Date.now()
          const child = utilityProcess.fork(arg.host, [], { serviceName: 'Orivon IPFS node', stdio: 'ignore' })
          const held = globalThis as unknown as { __hostMemoryNode?: unknown }
          held.__hostMemoryNode = child
          const types: string[] = []
          let failure: string | undefined
          child.on('message', (message: { type: string, message?: string }) => {
            types.push(message.type)
            if (message.type === 'failed') failure = message.message
          })
          child.postMessage({ type: 'start', config: { kind: 'ipfs-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: [], options: arg.options } })
          while (!types.includes('listening') && failure === undefined && Date.now() - started < arg.listeningByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
          return { types, failure, ms: Date.now() - started }
        }, { host: resolve('out/main/local-node-host.js'), apiPort: await freePort(), data, componentDir: resolve('resources', 'ipfs-node'), name: manifest.name, files: manifest.files, options: routingOptions(false), listeningByMs: 60_000 })
        record(`the IPFS node runs and its API answers (${JSON.stringify(run)})`, run.failure === undefined && run.types.includes('listening'))
        await scene(app, 'utility-processes', 'the IPFS node running, started offline', 0, names, { ipfs_node_start: run })
        await app.evaluate(() => { (globalThis as unknown as { __hostMemoryNode?: { kill: () => void } }).__hostMemoryNode?.kill() })
      } finally {
        await rm(data, { recursive: true, force: true })
      }
    })
  })
}, SCENE_TEST_MS)
