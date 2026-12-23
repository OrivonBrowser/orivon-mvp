/**
 * The bad networks a person may be on, one real `.eth` load each, on a Linux GitHub runner (the `network` jobs of
 * .github/workflows/eth-canary.yml). Each row gets a network namespace of its own; its traffic is forwarded out
 * through a veth pair, where nftables blocks and `tc netem` slows it, so nothing here touches the runner's own
 * connection to GitHub. The load is the live spec (src/packages/helios/e2e/e2e-eth-live.test.ts), one try, on a fresh profile.
 * It needs the e2e build and the local nodes' files, and refuses to run anywhere but a runner.
 *
 *   node scripts/ci/eth-canary-network.mjs --rows drop-quad9,delay-300 [--out <folder>]
 *   node scripts/ci/eth-canary-network.mjs --groups [ids|all] [--repeat n]   the workflow's matrix, at most two rows a job
 *   node scripts/ci/eth-canary-network.mjs --table <folder>     one table from every job's rows.json
 */
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { capRows, frozenEntries, frozenSaid, namesOf } from './eth-canary-cap.mjs'
import { FILTERED, startFilter, upstreamResolver } from './eth-canary-filter.mjs'
import { blockAges, nameOf, table, verdict } from './eth-canary-network-table.mjs'
import { startInspector } from './eth-canary-inspect.mjs'
import { WEB_PORTS_ROWS, portsNotApplied, webPortRules } from './eth-canary-ports.mjs'
import { SLEEP_ROWS, sleeper, sleptAttempt } from './eth-canary-sleep.mjs'
import { clockCommands, clockRestoreCommands } from './eth-canary.mjs'
import { OUTER_V6, deadDials, dualStack, hostsIn, setUpIpv6, tearDownIpv6 } from './eth-canary-ipv6.mjs'
import { CONTROL_HOST, addressesOf, probe } from './eth-canary-probe.mjs'
import { PROXY_ROWS, probeProxy, startRowProxy } from './eth-canary-proxy.mjs'
import { OUTER, TABLE, goneRules, netemArgs, notApplied, rowRed, ruleset } from './eth-canary-network-rules.mjs'
import { removeCgroup, sampleCgroup, setUpCgroup, standIn } from './eth-canary-weak.mjs'

export { blockAges, nameOf, netemArgs, notApplied, rowRed, ruleset, table, verdict }
export { goneRules }

const SPEC = 'src/packages/helios/e2e/e2e-eth-live.test.ts'
/** The files that name the servers a load asks: the light client's, the names over DNS-over-HTTPS and the IPFS node's. */
export const ASKED_FILES = ['src/packages/helios/integration/endpoints.ts', 'src/main/verifier/endpoints.ts', 'src/packages/ipfs/node/config.ts']
/** How long a row waits for its page to be whole on a slowed line; the spec's own wait is 120 s. */
const SLOW_WATCH_MS = 300_000
/** Longest one row may take, the longest wait among it. */
const ROW_TIMEOUT_MS = 11 * 60_000
export const ROWS_PER_JOB = 2

const NS = 'ethnet'
const INNER = 'veth-ns'
const OUTER_IP = '10.213.0.1'
const INNER_IP = '10.213.0.2'
const DOH_HOSTS = ['dns.quad9.net', 'cloudflare-dns.com', 'mozilla.cloudflare-dns.com', 'chrome.cloudflare-dns.com', 'one.one.one.one', 'dns.google']
const DOH_IPS = ['9.9.9.9', '149.112.112.112', '1.1.1.1', '1.0.0.1', '8.8.8.8', '8.8.4.4']
const BEACON_1 = 'ethereum-beacon-api.publicnode.com'
const BEACON_2 = 'lodestar-mainnet.chainsafe.io'
const CHECKPOINTS = [BEACON_1, BEACON_2, 'mainnet-checkpoint-sync.stakely.io']

const SLOW_BEACON = 'the first beacon server\'s block is often too old, and nothing younger replaces it in time'

/**
 * One row is one load. `block` is what the network refuses, `netem` how slow it is, `gone` a total loss that begins
 * when the page asks for its first file, `filtered` what a provider's own DNS answers some names with (eth-canary-filter.mjs),
 * `inspect` a program that inspects HTTPS with a root of its own, installed or not (eth-canary-inspect.mjs),
 * `known` why a row is expected to fail today, `limit` a weaker computer and its use measured (eth-canary-weak.mjs),
 * `ipv6` a network with only IPv6 (eth-canary-ipv6.mjs), `cap` whose connections freeze after 16 kB (eth-canary-cap.mjs).
 * `onDemand` rows measure, and run only when asked for.
 * @type {Array<{ id: string, site?: string, clockSeconds?: number, netem?: { delayMs?: number, lossPct?: number, rateKbit?: number },
 *   block?: { drop?: string[], reject?: string[], ips?: string[], udp?: boolean, liftAfterS?: number, webPortsOnly?: 'drop' | 'reject' }, gone?: number, filtered?: Record<string, string | null>, inspect?: 'trusted' | 'untrusted', known?: string,
 *   limit?: { cpu?: number, memoryMb?: number, swapMb?: number, diskMBs?: number }, ipv6?: boolean,
 *   cap?: string[] | 'all', proxy?: { system: string, direct?: boolean, connectPorts?: number[], auth?: boolean },
 *   sleep?: { forS: number, duringLoad?: boolean, lateS?: number, awake?: boolean }, onDemand?: boolean }>}
 */
export const ROWS = [
  { id: 'plain' },
  { id: 'tls-inspection', inspect: 'trusted' },
  { id: 'tls-inspection-untrusted', inspect: 'untrusted', known: 'a program answers in place of every server and the computer does not trust it: no page can open, and Orivon says why' },
  { id: 'drop-quad9', block: { drop: ['dns.quad9.net'] } },
  { id: 'drop-doh', block: { drop: DOH_HOSTS, ips: DOH_IPS } },
  { id: 'drop-chainsafe', block: { drop: [BEACON_2] } },
  { id: 'drop-stakely', block: { drop: ['ethereum-json-rpc.stakely.io'] } },
  { id: 'drop-blxr', block: { drop: ['eth.rpc.blxrbdn.com'] } },
  { id: 'drop-routing', block: { drop: ['delegated-ipfs.dev'] } },
  { id: 'drop-udp', block: { udp: true } },
  { id: 'drop-quad9-chainsafe', block: { drop: ['dns.quad9.net', BEACON_2] } },
  { id: 'drop-first-beacon', block: { drop: [BEACON_1] }, known: SLOW_BEACON },
  { id: 'reject-first-beacon', block: { reject: [BEACON_1] }, known: SLOW_BEACON },
  { id: 'outage-checkpoints-60s', block: { drop: CHECKPOINTS, liftAfterS: 60 } },
  { id: 'gone-5s', gone: 5 },
  { id: 'gone-45s', gone: 45 },
  { id: 'delay-300', netem: { delayMs: 300 } },
  { id: 'delay-600-loss-2', netem: { delayMs: 600, lossPct: 2 } },
  { id: 'filtered-dns', filtered: FILTERED },
  { id: 'filtered-dns-slow', filtered: FILTERED, netem: { delayMs: 600, lossPct: 2 } },
  { id: 'filtered-dns-quad9', filtered: FILTERED, block: { drop: ['dns.quad9.net'] } },
  { id: 'nxdomain-first-beacon', filtered: { [BEACON_1]: null }, block: { drop: ['dns.quad9.net'] }, known: SLOW_BEACON },
  { id: 'rate-1024', netem: { rateKbit: 1024 } },
  { id: 'rate-512', netem: { rateKbit: 512 } },
  { id: 'ahead-1h-quad9-chainsafe', clockSeconds: 3600, block: { drop: ['dns.quad9.net', BEACON_2] } },
  { id: 'behind-3m-first-beacon', clockSeconds: -180, block: { drop: [BEACON_1] }, known: SLOW_BEACON },
  { id: 'behind-2d-doh', clockSeconds: -2 * 86_400, block: { drop: DOH_HOSTS, ips: DOH_IPS } },
  { id: 'site-id', site: 'id.orivon.eth' },
  { id: 'site-virgil', site: 'virgil.eth' },
  { id: 'site-swarm', site: 'swarm.eth' },
  { id: 'site-evmnow', onDemand: true, site: 'evmnow.eth', known: 'a fresh ordinary IPFS node does not find it: nobody serves its files' },
  { id: 'site-olivida', onDemand: true, site: 'olivida.eth', known: 'a fresh ordinary IPFS node does not find it: nobody serves its files' },

  // A weak computer. `measured` limits nothing: it is what the others are read against.
  { id: 'measured', onDemand: true, limit: {} },
  { id: 'cpu-1', onDemand: true, limit: { cpu: 1 } },
  { id: 'cpu-half', onDemand: true, limit: { cpu: 0.5 } },
  { id: 'mem-3g', onDemand: true, limit: { memoryMb: 3072, swapMb: 1024 } },
  { id: 'weak-pc', limit: { cpu: 0.5, memoryMb: 3072, swapMb: 1024 } },
  { id: 'disk-slow', onDemand: true, limit: { diskMBs: 30 } },

  // Only IPv6, with DNS64 and NAT64.
  { id: 'site-swarm-docs', onDemand: true, site: 'docs.swarm.eth' },
  { id: 'ipv6-nat64', ipv6: true },
  { id: 'ipv6-nat64-id', ipv6: true, site: 'id.orivon.eth' },
  { id: 'ipv6-nat64-swarm-docs', ipv6: true, site: 'docs.swarm.eth' },

  // Only DNS and the web's two ports are let out.
  ...WEB_PORTS_ROWS,

  // A national network that freezes long answers, and one that also blocks names and servers.
  ...capRows({ drop: DOH_HOSTS, ips: DOH_IPS }),

  // The system has a proxy.
  ...PROXY_ROWS,

  // The computer sleeps and wakes.
  ...SLEEP_ROWS
]

/**
 * The rows asked for, each `repeat` times: a repeated row is named `id.2`, `id.3`, so each keeps its own folder.
 * @param {string | undefined} list row ids, comma separated; the nightly rows without one or for `all`
 * @param {number} [repeat]
 */
export function chosenRows (list, repeat = 1) {
  const all = list === undefined || list.trim() === '' || list.trim() === 'all'
  const named = (all ? ROWS.filter((row) => row.onDemand !== true).map((row) => row.id) : list.split(',')).map((name) => {
    const [id, run] = name.trim().split('.')
    const found = ROWS.find((row) => row.id === id)
    if (found === undefined) throw new Error(`no row ${id}: use ${ROWS.map((row) => row.id).join(', ')}`)
    return { ...found, run: run === undefined ? 1 : Number(run) }
  })
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error(`repeat is 1 to 10, not ${repeat}`)
  return Array.from({ length: repeat }, (_, again) => named.map((row) => ({ ...row, run: row.run + again }))).flat()
}

/** The matrix's jobs: at most `size` rows each, a long sleep alone, and never the same row twice in one, so its repeats meet different runners. */
export function groupsOf (rows, size = ROWS_PER_JOB) {
  const groups = []
  for (const row of rows) {
    const long = (other) => (other.sleep?.forS ?? 0) > 600
    const open = long(row) ? undefined : groups.find((group) => group.length < size && group.every((other) => other.id !== row.id && !long(other)))
    if (open === undefined) groups.push([row])
    else open.push(row)
  }
  return groups.map((group) => group.map(nameOf).join(','))
}

/** The line the live spec writes when the page asks for its first file: the page itself has been read. */
export const readingFiles = (line) => line.includes('the page\'s files are being asked for')

// Everything below changes the computer.

function sh (command, { input, optional = false } = {}) {
  const [file, ...args] = command
  const { status, stdout, stderr, error } = spawnSync(file, args, { encoding: 'utf8', input, timeout: 120_000 })
  if (status !== 0 && !optional) throw new Error(`${command.join(' ').slice(0, 120)} failed (${error?.message ?? status}): ${`${stdout ?? ''}${stderr ?? ''}`.trim().slice(-600)}`)
  return stdout ?? ''
}
const sudo = (command, options) => sh(['sudo', ...command], options)

function tearDown () {
  const pids = sudo(['ip', 'netns', 'pids', NS], { optional: true }).split(/\s+/).filter((pid) => pid !== '')
  if (pids.length > 0) sudo(['kill', '-9', ...pids], { optional: true })
  sudo(['ip', 'netns', 'del', NS], { optional: true })
  sudo(['ip', 'link', 'del', OUTER], { optional: true })
  sudo(['nft', 'delete', 'table', 'inet', TABLE], { optional: true })
  tearDownIpv6({ sudo })
  removeCgroup({ sudo })
}

function setUp (resolver, ipv6Pairs) {
  tearDown()
  if (ipv6Pairs !== undefined) return setUpIpv6({ ns: NS, outer: OUTER, inner: INNER, upstream: resolver, pairs: ipv6Pairs, sudo })
  sudo(['ip', 'netns', 'add', NS])
  sudo(['ip', 'link', 'add', OUTER, 'type', 'veth', 'peer', 'name', INNER])
  sudo(['ip', 'link', 'set', INNER, 'netns', NS])
  sudo(['ip', 'addr', 'add', `${OUTER_IP}/24`, 'dev', OUTER])
  sudo(['ip', 'link', 'set', OUTER, 'up'])
  const inside = (command) => sudo(['ip', 'netns', 'exec', NS, ...command])
  inside(['ip', 'link', 'set', 'lo', 'up'])
  inside(['ip', 'addr', 'add', `${INNER_IP}/24`, 'dev', INNER])
  inside(['ip', 'link', 'set', INNER, 'up'])
  inside(['ip', 'route', 'add', 'default', 'via', OUTER_IP])
  // netem counts packets: without this a 64 KB segment would pass as one.
  sudo(['ethtool', '-K', OUTER, 'tso', 'off', 'gso', 'off', 'gro', 'off'])
  inside(['ethtool', '-K', INNER, 'tso', 'off', 'gso', 'off', 'gro', 'off'])
  sudo(['mkdir', '-p', `/etc/netns/${NS}`])
  sudo(['tee', `/etc/netns/${NS}/resolv.conf`], { input: `nameserver ${resolver}\n` })
  sudo(['sysctl', '-qw', 'net.ipv4.ip_forward=1'])
  const nat = ['-t', 'nat', 'POSTROUTING', '-s', '10.213.0.0/24', '-j', 'MASQUERADE']
  if (spawnSync('sudo', ['iptables', ...nat.toSpliced(2, 0, '-C')]).status !== 0) sudo(['iptables', ...nat.toSpliced(2, 0, '-A')])
  // Docker's forwarding policy on a runner is DROP.
  for (const way of ['-i', '-o']) {
    if (spawnSync('sudo', ['iptables', '-C', 'FORWARD', way, OUTER, '-j', 'ACCEPT']).status !== 0) sudo(['iptables', '-I', 'FORWARD', way, OUTER, '-j', 'ACCEPT'])
  }
}

function slowDown (netem) {
  const { up, down } = netemArgs(netem)
  if (spawnSync('sudo', ['modprobe', 'sch_netem']).status !== 0) sudo(['sh', '-c', 'apt-get update && apt-get install -y "linux-modules-extra-$(uname -r)" && modprobe sch_netem'])
  if (up.length > 0) sudo(['ip', 'netns', 'exec', NS, 'tc', 'qdisc', 'add', 'dev', INNER, 'root', 'netem', ...up])
  if (down.length > 0) sudo(['tc', 'qdisc', 'add', 'dev', OUTER, 'root', 'netem', ...down])
}

/** The environment a command inside the namespace keeps: sudo passes none of it on. */
export const passedOn = (env) => Object.entries(env).filter(([name, value]) => value !== undefined && /^(PATH|HOME|CI|GITHUB_ACTIONS|TMPDIR|LANG|LC_.*|ORIVON_.*)$/.test(name)).map(([name, value]) => `${name}=${value}`)

/** A command for `sudo` that runs inside the namespace as the runner's own user. */
const inNamespace = (command, env = {}, assignments = []) => {
  const { uid, gid } = userInfo()
  return ['ip', 'netns', 'exec', NS, 'setpriv', `--reuid=${uid}`, `--regid=${gid}`, '--init-groups', 'env', ...passedOn({ ...process.env, ...env }), ...assignments, ...command]
}

function probeInside (spec, assignments) {
  const out = sudo(inNamespace([process.execPath, 'scripts/ci/eth-canary-network.mjs', '--probe', JSON.stringify(spec)], {}, assignments))
  return JSON.parse(out.trim().split('\n').at(-1))
}

/** Packets this row's rules dropped or refused so far. */
const dropped = () => [...sudo(['nft', 'list', 'table', 'inet', TABLE], { optional: true }).matchAll(/counter packets (\d+)/g)].reduce((sum, match) => sum + Number(match[1]), 0)

/** What a sleeping row is reached by. */
const sleepNet = {
  link: OUTER,
  pids: () => sudo(['ip', 'netns', 'pids', NS]).split(/\s+/).filter((pid) => pid !== '').map(Number),
  signal: (name, pids) => { if (pids.length > 0) sudo(['kill', `-${name}`, ...pids.map(String)], { optional: true }) },
  connections: () => sudo(['conntrack', '-L', '-s', INNER_IP], { optional: true }),
  rules: (commands) => sudo(['nft', '-f', '-'], { input: commands }),
  down: () => sudo(['ip', 'netns', 'exec', NS, 'ip', 'link', 'set', INNER, 'down']),
  up: () => {
    sudo(['ip', 'netns', 'exec', NS, 'ip', 'link', 'set', INNER, 'up'])
    sudo(['ip', 'netns', 'exec', NS, 'ip', 'route', 'replace', 'default', 'via', OUTER_IP])
  }
}

const addRule = (rule) => sudo(['nft', 'add', 'rule', 'inet', TABLE, 'forward', ...rule.split(' ')])
const flushRules = () => sudo(['nft', 'flush', 'chain', 'inet', TABLE, 'forward'])

/** Runs the spec inside the namespace, calling `onLine` for every line it prints. */
function runSpec (env, onLine, assignments, timeoutMs) {
  const child = spawn('sudo', inNamespace([process.execPath, 'scripts/run/run-headless.mjs', 'npx', 'vitest', 'run', '--config', 'test/vitest.e2e.config.ts', SPEC], env, assignments), { stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      process.stdout.write(chunk)
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()
      for (const line of lines) onLine(line)
    })
  }
  return new Promise((done) => {
    const timer = setTimeout(tearDown, timeoutMs)
    child.once('close', (status) => { clearTimeout(timer); done(status) })
  })
}

async function runRow (row, out) {
  const outcome = {}
  const name = nameOf(row)
  const folder = join(out, name)
  rmSync(folder, { recursive: true, force: true })
  const timers = []
  const startedAt = Date.now()
  let stopFilter = () => {}
  let inspector
  let proxy
  const started = performance.now()
  const trueNow = () => startedAt + (performance.now() - started)
  const offBy = () => Math.round(Number(sh([process.execPath, '-p', 'Date.now()'])) - trueNow() - row.clockSeconds * 1000)
  let sampler
  try {
    const resolver = upstreamResolver()
    const block = row.block ?? {}
    const drop = [...new Set([...await addressesOf(block.drop ?? []), ...(block.ips ?? [])])]
    const reject = await addressesOf(block.reject ?? [])
    const asked = ASKED_FILES.map((file) => readFileSync(file, 'utf8'))
    const known = [...hostsIn(asked), ...DOH_HOSTS, CONTROL_HOST]
    setUp(resolver, row.ipv6 === true ? await dualStack(known, resolver) : undefined)
    sudo(['nft', '-f', '-'], { input: ruleset({ drop, reject, udp: block.udp, resolver, webPortsOnly: block.webPortsOnly, proxy: row.proxy, cap: row.cap }) })
    if (row.filtered !== undefined) stopFilter = await startFilter({ names: row.filtered, upstream: resolver, listen: OUTER_IP, link: OUTER, resolvConf: `/etc/netns/${NS}/resolv.conf`, sudo, sh })
    if (row.netem !== undefined) slowDown(row.netem)
    if (row.inspect !== undefined) inspector = await startInspector({ listen: OUTER_IP, link: OUTER, trusted: row.inspect === 'trusted', sudo, sh })
    mkdirSync(folder, { recursive: true })
    if (row.proxy !== undefined) proxy = await startRowProxy({ row, folder, sudo, sh })
    const reached = row.proxy !== undefined ? probeInside({ proxy: row.proxy, control: CONTROL_HOST }, proxy.assignments) : probeInside({ drop, reject, udp: block.udp === true, webPortsOnly: block.webPortsOnly, filtered: row.filtered, ipv6: row.ipv6, root: inspector?.certificate, cap: row.cap, resolver: row.ipv6 === true ? OUTER_V6 : resolver, timeoutMs: 4000 })
    outcome.probe = reached
    outcome.notApplied = notApplied(row, reached)
    if (outcome.notApplied !== undefined) return outcome
    proxy?.reset()
    if (row.cap !== undefined) sudo(['nft', 'flush', 'set', 'inet', TABLE, 'frozen'])
    if (row.clockSeconds !== undefined) {
      // Stopping a time service takes seconds, so the time to set is read after it.
      for (const [file, args] of clockCommands('linux', 0).slice(0, -1)) sh([file, ...args])
      const [file, args] = clockCommands('linux', trueNow() + row.clockSeconds * 1000).at(-1)
      sh([file, ...args])
      outcome.clockOffByMs = [offBy()]
    }
    let lifting = false
    let gone = false
    const env = {
      ORIVON_ETH_LIVE: '1',
      ORIVON_ETH_LIVE_SETTING: name,
      ORIVON_ETH_LIVE_OUT: folder,
      ORIVON_ETH_LIVE_SITES: row.site ?? 'vitalik.eth',
      ORIVON_ETH_LIVE_ATTEMPTS: '1',
      ORIVON_ETH_LIVE_SETTINGS: '1',
      ORIVON_VERIFIER_LOG: '1',
      ORIVON_IPFS_NODE_LOG: '1'
    }
    if (row.netem !== undefined || row.limit !== undefined || row.ipv6 === true) env.ORIVON_ETH_LIVE_WATCH_MS = String(SLOW_WATCH_MS)
    // An error page shown while the network is away is not what the person is left with.
    const awayS = block.liftAfterS ?? row.gone ?? row.sleep?.lateS
    if (awayS !== undefined) env.ORIVON_ETH_LIVE_ERROR_SETTLED_MS = String((awayS + 30) * 1000)
    let asleep
    if (row.sleep !== undefined) {
      env.ORIVON_ETH_LIVE_SLEEP = JSON.stringify(row.sleep)
      // A load the sleep interrupts is watched past it.
      if (row.sleep.duringLoad === true) env.ORIVON_ETH_LIVE_WATCH_MS = String((row.sleep.forS + 120) * 1000)
      // A network that is back late leaves the same time after it as any load has.
      if (row.sleep.lateS !== undefined) env.ORIVON_ETH_LIVE_WATCH_MS = String((row.sleep.lateS + 120) * 1000)
      env.ORIVON_ETH_LIVE_WAKE_FILE = join(folder, 'wake.json')
      asleep = sleeper({ sleep: row.sleep, wakeFile: env.ORIVON_ETH_LIVE_WAKE_FILE, net: sleepNet })
    }
    const trace = row.ipv6 === true ? join(folder, 'connect.txt') : undefined
    const assignments = [...proxy?.assignments ?? []]
    if (row.limit !== undefined) setUpCgroup(row.limit, { sudo, sh })
    if (row.limit !== undefined || trace !== undefined) assignments.push(standIn(join(folder, 'stand-in'), { cgroup: row.limit !== undefined, trace }))
    if (row.limit !== undefined) sampler = sampleCgroup()
    const lines = []
    const specStarted = performance.now()
    await runSpec(env, (line) => {
      lines.push(`${((performance.now() - specStarted) / 1000).toFixed(1)} ${line}`)
      asleep?.onLine(line)
      // Counted from the browser's first line, not from the test runner's start.
      if (block.liftAfterS !== undefined && !lifting && line.includes('[main]')) {
        lifting = true
        timers.push(setTimeout(() => { outcome.dropped = dropped(); flushRules() }, block.liftAfterS * 1000))
      }
      if (row.gone !== undefined && !gone && readingFiles(line)) {
        gone = true
        for (const rule of goneRules()) addRule(rule)
        timers.push(setTimeout(() => { outcome.dropped = dropped(); flushRules() }, row.gone * 1000))
      }
    }, assignments, ROW_TIMEOUT_MS + (row.sleep?.forS ?? 0) * 1000)
    writeFileSync(join(folder, 'lines.log'), `${lines.join('\n')}\n`)
    if (asleep !== undefined) {
      outcome.notApplied = asleep.end()
      asleep.said.dropped = dropped()
    }
    if (row.gone !== undefined) {
      outcome.dropped ??= dropped()
      if (!gone) outcome.notApplied = 'the page asked for no file of its own, so the network never went'
      else if (outcome.dropped === 0) outcome.notApplied = 'no packet met the outage'
    }
    if (block.liftAfterS !== undefined && (outcome.dropped ?? dropped()) === 0) outcome.notApplied = 'no packet met the outage'
    if (row.clockSeconds !== undefined) outcome.clockOffByMs.push(offBy())
    if (row.cap !== undefined) outcome.frozen = frozenSaid(frozenEntries(sudo(['nft', '-j', 'list', 'set', 'inet', TABLE, 'frozen'])), await namesOf(known))
    if (trace !== undefined) outcome.deadDials = deadDials(readFileSync(trace, 'utf8'))
    if (proxy !== undefined) {
      const { unasked, ...said } = await proxy.end(known)
      outcome.proxy = said
      outcome.notApplied = unasked
    }
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
    if (sampler !== undefined) {
      const { timeline, ...usage } = sampler.stop(new Map((result.processes ?? []).map(({ pid, name }) => [pid, name])))
      writeFileSync(join(folder, 'cpu.json'), JSON.stringify({ ...usage, timeline }))
      outcome.usage = usage
    }
    if (asleep === undefined) outcome.attempt = result.sites[0]?.attempts[0]
    else ({ attempt: outcome.attempt, note: outcome.slept } = sleptAttempt(result, row.sleep, asleep.said))
    outcome.blocks = blockAges({ log: result.log, state: result.reports.at(-1) })
    outcome.linkBytes = JSON.parse(sh(['ip', '-s', '-j', 'link', 'show', OUTER]))[0]?.stats64?.tx?.bytes
    if (outcome.attempt === undefined) outcome.error = 'the spec tried no site'
  } catch (error) {
    outcome.error = error.message
  } finally {
    for (const timer of timers) clearTimeout(timer)
    sampler?.stop()
    if (row.clockSeconds !== undefined) {
      const [file, args] = clockCommands('linux', trueNow()).at(-1)
      sh([file, ...args], { optional: true })
      for (const [restore, restoreArgs] of clockRestoreCommands('linux')) sh([restore, ...restoreArgs], { optional: true })
    }
    inspector?.stop()
    proxy?.stop()
    stopFilter()
    tearDown()
  }
  return outcome
}

function publish (markdown) {
  console.log(markdown)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
}

/** Every job's rows.json under `folder`, in the order of ROWS. */
export function gather (folder) {
  const entries = readdirSync(folder, { recursive: true }).filter((name) => String(name).endsWith('rows.json'))
    .flatMap((name) => JSON.parse(readFileSync(join(folder, String(name)), 'utf8')))
  const at = (entry) => ROWS.findIndex((row) => row.id === entry.id)
  return entries.sort((a, b) => at(a) - at(b) || (a.run ?? 1) - (b.run ?? 1))
}

if (isInvokedDirectly(import.meta.url)) {
  const argv = process.argv.slice(2)
  const flag = (name) => { const at = argv.indexOf(name); return at === -1 ? undefined : argv[at + 1] }
  if (argv.includes('--groups')) {
    console.log(JSON.stringify(groupsOf(chosenRows(flag('--groups'), Number(flag('--repeat') || 1)))))
  } else if (argv.includes('--table')) {
    publish(table(gather(flag('--table'))))
  } else if (process.env.GITHUB_ACTIONS !== 'true' || process.platform !== 'linux') {
    console.error('[eth-canary-network] this changes the computer\'s network and clock, so it runs only on a Linux GitHub runner')
    process.exit(2)
  } else if (argv.includes('--probe')) {
    const spec = JSON.parse(flag('--probe'))
    console.log(JSON.stringify(await (spec.proxy === undefined ? probe(spec) : probeProxy(spec))))
    process.exit(0)
  } else {
    const out = resolve(flag('--out') ?? join('qa-artifacts', 'eth-network'))
    mkdirSync(out, { recursive: true })
    const entries = []
    let red = false
    for (const row of chosenRows(flag('--rows'))) {
      console.log(`[eth-canary-network] ${nameOf(row)}`)
      const outcome = await runRow(row, out)
      red ||= rowRed(row, outcome)
      entries.push({ id: row.id, run: row.run, site: row.site, known: row.known, outcome })
      writeFileSync(join(out, 'rows.json'), JSON.stringify(entries, null, 2))
    }
    publish(table(entries))
    process.exit(red ? 1 : 0)
  }
}
