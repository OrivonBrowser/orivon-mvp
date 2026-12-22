/**
 * The bad networks a person may be on, one real `.eth` load each, on a Linux GitHub runner (the `network` jobs of
 * .github/workflows/eth-canary.yml). Each row gets a network namespace of its own; its traffic is forwarded out
 * through a veth pair, where nftables blocks and `tc netem` slows it, so nothing here touches the runner's own
 * connection to GitHub. The load is the live spec (test/web3/e2e-eth-live.test.ts), one try, on a fresh profile.
 * It needs the e2e build and the local nodes' files, and refuses to run anywhere but a runner.
 *
 *   node scripts/ci/eth-canary-network.mjs --rows drop-quad9,delay-300 [--out <folder>]
 *   node scripts/ci/eth-canary-network.mjs --groups [ids|all] [--repeat n]   the workflow's matrix, at most two rows a job
 *   node scripts/ci/eth-canary-network.mjs --table <folder>     one table from every job's rows.json
 */
import { spawn, spawnSync } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { Resolver, lookup } from 'node:dns/promises'
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { FILTERED, startFilter, upstreamResolver } from './eth-canary-filter.mjs'
import { clockCommands, clockHeld, clockRestoreCommands, siteCell } from './eth-canary.mjs'
import { NAT64_PREFIX, OUTER_V6, deadDials, dualStack, hostsIn, setUpIpv6, tearDownIpv6 } from './eth-canary-ipv6.mjs'
import { removeCgroup, sampleCgroup, setUpCgroup, standIn, usageNote } from './eth-canary-weak.mjs'

const SPEC = 'test/web3/e2e-eth-live.test.ts'
/** How long a row waits for its page to be whole on a slowed line; the spec's own wait is 120 s. */
const SLOW_WATCH_MS = 300_000
/** Longest one row may take, the longest wait among it. */
const ROW_TIMEOUT_MS = 9 * 60_000
export const ROWS_PER_JOB = 2

const NS = 'ethnet'
const OUTER = 'veth-eth'
const INNER = 'veth-ns'
const OUTER_IP = '10.213.0.1'
const INNER_IP = '10.213.0.2'
const TABLE = 'ethnet'
const CONTROL_HOST = 'github.com'
const DOH_HOSTS = ['dns.quad9.net', 'cloudflare-dns.com', 'mozilla.cloudflare-dns.com', 'chrome.cloudflare-dns.com', 'one.one.one.one', 'dns.google']
const DOH_IPS = ['9.9.9.9', '149.112.112.112', '1.1.1.1', '1.0.0.1', '8.8.8.8', '8.8.4.4']
const BEACON_1 = 'ethereum-beacon-api.publicnode.com'
const BEACON_2 = 'lodestar-mainnet.chainsafe.io'
const CHECKPOINTS = [BEACON_1, BEACON_2, 'mainnet-checkpoint-sync.stakely.io']

const SLOW_BEACON = 'the first beacon server\'s block is often too old, and nothing younger replaces it in time'
const NARROW = 'the page is there to read, and its files are still arriving when the wait ends'

/**
 * One row is one load. `block` is what the network refuses, `netem` how slow it is, `gone` a total loss that begins
 * when the page asks for its first file, `filtered` what a provider's own DNS answers some names with (eth-canary-filter.mjs),
 * `known` why a row is expected to fail today, `limit` a weaker computer and its use measured (eth-canary-weak.mjs),
 * `ipv6` a network with only IPv6 (eth-canary-ipv6.mjs).
 * @type {Array<{ id: string, site?: string, clockSeconds?: number, netem?: { delayMs?: number, lossPct?: number, rateKbit?: number },
 *   block?: { drop?: string[], reject?: string[], ips?: string[], udp?: boolean, liftAfterS?: number }, gone?: number, filtered?: Record<string, string | null>, known?: string,
 *   limit?: { cpu?: number, memoryMb?: number, swapMb?: number, diskMBs?: number }, ipv6?: boolean }>}
 */
export const ROWS = [
  { id: 'plain' },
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
  { id: 'gone-45s', gone: 45, known: 'files asked for while the network is gone are not all asked for again in time' },
  { id: 'delay-300', netem: { delayMs: 300 } },
  { id: 'delay-600-loss-2', netem: { delayMs: 600, lossPct: 2 } },
  { id: 'filtered-dns', filtered: FILTERED },
  { id: 'filtered-dns-slow', filtered: FILTERED, netem: { delayMs: 600, lossPct: 2 } },
  { id: 'filtered-dns-quad9', filtered: FILTERED, block: { drop: ['dns.quad9.net'] } },
  { id: 'nxdomain-first-beacon', filtered: { [BEACON_1]: null }, block: { drop: ['dns.quad9.net'] }, known: SLOW_BEACON },
  { id: 'rate-1024', netem: { rateKbit: 1024 } },
  { id: 'rate-512', netem: { rateKbit: 512 }, known: NARROW },
  { id: 'ahead-1h-quad9-chainsafe', clockSeconds: 3600, block: { drop: ['dns.quad9.net', BEACON_2] } },
  { id: 'behind-3m-first-beacon', clockSeconds: -180, block: { drop: [BEACON_1] }, known: SLOW_BEACON },
  { id: 'behind-2d-doh', clockSeconds: -2 * 86_400, block: { drop: DOH_HOSTS, ips: DOH_IPS } },
  { id: 'site-id', site: 'id.orivon.eth' },
  { id: 'site-virgil', site: 'virgil.eth' },
  { id: 'site-swarm', site: 'swarm.eth', known: 'a first visit over Swarm takes longer than the wait' },
  { id: 'site-evmnow', site: 'evmnow.eth', known: 'its files are on peers that are hard to reach' },
  { id: 'site-olivida', site: 'olivida.eth', known: 'a gateway answers 404 for a block that is there, and is not asked again' },

  // A weak computer. `measured` limits nothing: it is what the others are read against.
  { id: 'measured', limit: {} },
  { id: 'cpu-1', limit: { cpu: 1 } },
  { id: 'cpu-half', limit: { cpu: 0.5 } },
  { id: 'mem-3g', limit: { memoryMb: 3072, swapMb: 1024 } },
  { id: 'weak-pc', limit: { cpu: 0.5, memoryMb: 3072, swapMb: 1024 } },
  { id: 'disk-slow', limit: { diskMBs: 30 } },

  // Only IPv6, with DNS64 and NAT64.
  { id: 'site-swarm-docs', site: 'docs.swarm.eth' },
  { id: 'ipv6-nat64', ipv6: true },
  { id: 'ipv6-nat64-id', ipv6: true, site: 'id.orivon.eth' },
  { id: 'ipv6-nat64-swarm-docs', ipv6: true, site: 'docs.swarm.eth' }
]

/**
 * The rows asked for, each `repeat` times: a repeated row is named `id.2`, `id.3`, so each keeps its own folder.
 * @param {string | undefined} list row ids, comma separated; every row without one, or for `all`
 * @param {number} [repeat]
 */
export function chosenRows (list, repeat = 1) {
  const all = list === undefined || list.trim() === '' || list.trim() === 'all'
  const named = (all ? ROWS.map((row) => row.id) : list.split(',')).map((name) => {
    const [id, run] = name.trim().split('.')
    const found = ROWS.find((row) => row.id === id)
    if (found === undefined) throw new Error(`no row ${id}: use ${ROWS.map((row) => row.id).join(', ')}`)
    return { ...found, run: run === undefined ? 1 : Number(run) }
  })
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error(`repeat is 1 to 10, not ${repeat}`)
  return Array.from({ length: repeat }, (_, again) => named.map((row) => ({ ...row, run: row.run + again }))).flat()
}

export const nameOf = ({ id, run }) => run === undefined || run === 1 ? id : `${id}.${run}`

/** The matrix's jobs: at most `size` rows each, and never the same row twice in one, so its repeats meet different runners. */
export function groupsOf (rows, size = ROWS_PER_JOB) {
  const groups = []
  for (const row of rows) {
    const open = groups.find((group) => group.length < size && group.every((other) => other.id !== row.id))
    if (open === undefined) groups.push([row])
    else open.push(row)
  }
  return groups.map((group) => group.map(nameOf).join(','))
}

/**
 * netem arguments for what leaves the namespace (`up`) and what arrives (`down`): the delay is added one way.
 * @param {{ delayMs?: number, lossPct?: number, rateKbit?: number }} netem
 */
export function netemArgs ({ delayMs, lossPct, rateKbit }) {
  const shape = [...(lossPct === undefined ? [] : ['loss', `${lossPct}%`]), ...(rateKbit === undefined ? [] : ['rate', `${rateKbit}kbit`])]
  const limit = rateKbit === undefined ? '10000' : '100'
  const up = [...(delayMs === undefined ? [] : ['delay', `${delayMs}ms`]), ...shape]
  return { up: up.length === 0 ? [] : [...up, 'limit', limit], down: shape.length === 0 ? [] : [...shape, 'limit', limit] }
}

const fromInside = `iifname "${OUTER}"`

/**
 * The nftables ruleset of a row, on the forwarding hook, so a block is silent as a firewall's is and only the
 * namespace's traffic meets it. `drop` and `reject` are IPv4 addresses; `resolver` is the one DNS server UDP may reach.
 * @param {{ drop?: string[], reject?: string[], udp?: boolean, resolver: string }} blocks
 */
export function ruleset ({ drop = [], reject = [], udp = false, resolver }) {
  const rules = []
  if (drop.length > 0) rules.push(`${fromInside} ip daddr { ${drop.join(', ')} } counter drop`)
  if (reject.length > 0) {
    rules.push(`${fromInside} ip daddr { ${reject.join(', ')} } meta l4proto tcp counter reject with tcp reset`)
    rules.push(`${fromInside} ip daddr { ${reject.join(', ')} } counter reject with icmpx admin-prohibited`)
  }
  if (udp) rules.push(`${fromInside} ip daddr ${resolver} udp dport 53 accept`, `${fromInside} meta l4proto udp counter drop`)
  return `table inet ${TABLE} {\n  chain forward {\n    type filter hook forward priority -10; policy accept;\n${rules.map((rule) => `    ${rule}\n`).join('')}  }\n}\n`
}

export const goneRules = () => [`${fromInside} counter drop`, `oifname "${OUTER}" counter drop`]

/** The line the live spec writes when the page asks for its first file: the page itself has been read. */
export const readingFiles = (line) => line.includes('the page\'s files are being asked for')

/** What a row's blocks did, from the probe run inside the namespace; `undefined` says they took. */
export function notApplied (row, probe) {
  if (probe.control !== 'connected') return `${CONTROL_HOST} could not be reached from inside either (${probe.control})`
  if (row.ipv6 === true && (probe.v4Literal !== 'ENETUNREACH' || !String(probe.synthesized).startsWith(NAT64_PREFIX))) return `not IPv6 only: an IPv4 address ${probe.v4Literal}, ipv4only.arpa ${probe.synthesized}`
  const through = (probe.blocked ?? []).filter(({ got, refused }) => got === 'connected' || (refused === true && got !== 'ECONNREFUSED'))
  if (through.length > 0) return `not blocked as asked: ${through.map(({ address, got }) => `${address} ${got}`).join(', ')}`
  if (row.block?.udp === true && (probe.udpOther !== 'no answer' || probe.udpResolver !== 'answered')) return `UDP: another server ${probe.udpOther}, the resolver ${probe.udpResolver}`
  const expected = row.filtered === undefined ? undefined : Object.values(row.filtered)[0] ?? 'ENOTFOUND'
  if (expected !== undefined && probe.filtered !== expected) return `the DNS filter did not answer: ${probe.filtered}`
  const delay = row.netem?.delayMs
  if (delay !== undefined && probe.controlMs < delay * 0.8) return `a connection took ${probe.controlMs} ms, under the ${delay} ms added`
  return undefined
}

/** `opened`, `failed`, `not applied` or `broken` (the spec gave no result, or the clock moved). */
export function verdict (outcome) {
  if (outcome.notApplied !== undefined) return 'not applied'
  if (outcome.error !== undefined || outcome.attempt === undefined || (outcome.clockOffByMs !== undefined && !clockHeld(outcome.clockOffByMs))) return 'broken'
  return outcome.attempt.ok ? 'opened' : 'failed'
}

/** A job is red for a row that should open and did not, and for a row that could not be tried as asked. */
export function rowRed (row, outcome) {
  const got = verdict(outcome)
  return got === 'not applied' || got === 'broken' || (got === 'failed' && row.known === undefined)
}

const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')
const seconds = (ms) => ms === undefined ? 'never' : `${(ms / 1000).toFixed(1)} s`
const megabytes = (bytes) => (bytes / 1_000_000).toFixed(2)

/**
 * What the light client's own lines and Settings said of how old the blocks it was given were.
 * @param {{ log?: string[], state?: string }} [said]
 */
export function blockAges ({ log = [], state } = {}) {
  const refused = [...new Set(log.flatMap((line) => /newest block the servers gave is (\d+) seconds old/.exec(line)?.[1] ?? []))]
  const produced = /produced ([^.]+)/.exec(state ?? '')?.[1]
  return [refused.length === 0 ? undefined : `refused ${refused.length === 1 ? 'a block' : 'blocks'} ${refused.map((age) => `${age} s`).join(' and ')} old`, produced === undefined ? undefined : `head produced ${produced}`]
    .filter((part) => part !== undefined).join('; ')
}

function cells (outcome) {
  const attempt = outcome.attempt
  if (attempt === undefined) return ['-', '-', '-']
  const { files } = attempt
  const size = files === undefined ? '-' : `${files.arrived}/${files.asked} files, ${megabytes(files.arrivedBytes)} of ${megabytes(files.neededBytes)} MB${files.unsized === 0 ? '' : ` and ${files.unsized} unsized`}${outcome.linkBytes === undefined ? '' : `; link carried ${megabytes(outcome.linkBytes)} MB`}`
  return [seconds(attempt.steps?.readableMs), attempt.ok ? seconds(attempt.ms) : `not in ${(attempt.ms / 1000).toFixed(0)} s`, size]
}

export function table (entries) {
  const lines = entries.map(({ id, run, site, known, outcome }) => {
    const got = verdict(outcome)
    const attempt = outcome.attempt
    const notes = [
      outcome.notApplied, outcome.error,
      outcome.clockOffByMs === undefined || clockHeld(outcome.clockOffByMs) ? undefined : 'the clock did not stay as set',
      known === undefined ? undefined : got === 'opened' ? `known to fail, and it opened this time: the mark stays until it opens repeatedly (${known})` : `known: ${known}`,
      outcome.blocks,
      outcome.usage === undefined ? undefined : `${attempt?.steps?.syncedMs === undefined ? '' : `synced ${seconds(attempt.steps.syncedMs)}; `}${usageNote(outcome.usage)}`,
      outcome.deadDials === undefined ? undefined : `dialled with no way there: ${outcome.deadDials.slice(0, 8).map(([address, count]) => `${address} x${count}`).join(', ') || 'nothing'}`,
      got !== 'failed' ? undefined : `page: ${`${attempt.title}. ${attempt.words}`.slice(0, 200)}`,
      got !== 'failed' || !attempt.files?.missing.length ? undefined : `missing: ${attempt.files.missing.slice(0, 6).join(' ')}`
    ].filter((note) => note !== undefined && note !== '')
    return `| ${nameOf({ id, run })} | ${site ?? 'vitalik.eth'} | ${got} | ${cells(outcome).join(' | ')} | ${cell(notes.join('; '))} |`
  })
  const processors = [...new Set(entries.flatMap(({ outcome }) => outcome.usage?.processor ?? []))]
  return `| Row | Site | Result | Readable | Whole | Page's files | Notes |\n|---|---|---|---|---|---|---|\n${lines.join('\n')}\n${processors.length === 0 ? '' : `\nProcessors: ${processors.join('; ')}\n`}${repeats(entries)}`
}

/** How often each repeated row opened, with every time it took: what a before and after of two branches is read from. */
function repeats (entries) {
  const byRow = Map.groupBy(entries, (entry) => entry.id)
  if ([...byRow.values()].every((runs) => runs.length < 2)) return ''
  const lines = [...byRow].map(([id, runs]) => {
    const opened = runs.filter(({ outcome }) => verdict(outcome) === 'opened').length
    const times = (pick) => runs.map(({ outcome }) => pick(outcome)).join(', ')
    return `| ${id} | ${opened}/${runs.length} | ${times((outcome) => cells(outcome)[0])} | ${times((outcome) => cells(outcome)[1])} |`
  })
  return `\n| Row | Opened | Readable | Whole |\n|---|---|---|---|\n${lines.join('\n')}\n`
}

// Everything below changes the computer.

function sh (command, { input, optional = false } = {}) {
  const [file, ...args] = command
  const { status, stdout, stderr, error } = spawnSync(file, args, { encoding: 'utf8', input, timeout: 120_000 })
  if (status !== 0 && !optional) throw new Error(`${command.join(' ').slice(0, 120)} failed (${error?.message ?? status}): ${`${stdout ?? ''}${stderr ?? ''}`.trim().slice(-600)}`)
  return stdout ?? ''
}
const sudo = (command, options) => sh(['sudo', ...command], options)

async function addressesOf (hosts) {
  const found = new Set()
  for (const host of hosts) {
    const asked = [lookup(host, { all: true, family: 4 }).then((list) => list.map((entry) => entry.address))]
    for (const server of ['9.9.9.9', '1.1.1.1', '8.8.8.8']) {
      const resolver = new Resolver({ timeout: 3000, tries: 2 })
      resolver.setServers([server])
      asked.push(resolver.resolve4(host))
    }
    const answers = (await Promise.allSettled(asked)).flatMap((answer) => answer.status === 'fulfilled' ? answer.value : [])
    if (answers.length === 0) throw new Error(`no address for ${host}`)
    for (const address of answers) found.add(address)
  }
  return [...found]
}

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

function dial (address, port, timeoutMs, family = 4) {
  return new Promise((done) => {
    const socket = connect({ host: address, port, family })
    const end = (got) => { socket.destroy(); done(got) }
    socket.setTimeout(timeoutMs, () => end('timed out'))
    socket.once('connect', () => end('connected'))
    socket.once('error', (error) => end(error.code ?? error.message))
  })
}

/** A DNS question for `github.com` sent to `server` over UDP. */
function askUdp (server) {
  const question = Buffer.from('12340100000100000000000006676974687562' + '03636f6d0000010001', 'hex')
  return new Promise((done) => {
    const socket = createSocket('udp4')
    const end = (got) => { clearTimeout(timer); socket.close(); done(got) }
    const timer = setTimeout(() => end('no answer'), 4000)
    socket.once('message', () => end('answered'))
    socket.once('error', (error) => end(error.code ?? error.message))
    socket.send(question, 53, server)
  })
}

/** Run inside the namespace: what can be reached from there. */
async function probe ({ drop, reject, udp, filtered, ipv6, resolver, timeoutMs }) {
  const blocked = await Promise.all([...drop.map((address) => ({ address })), ...reject.map((address) => ({ address, refused: true }))]
    .map(async (entry) => ({ ...entry, got: await dial(entry.address, 443, timeoutMs) })))
  const started = performance.now()
  const control = await dial(CONTROL_HOST, 443, 20_000, ipv6 ? 6 : 4)
  const controlMs = Math.round(performance.now() - started)
  const extra = udp ? { udpResolver: await askUdp(resolver), udpOther: await askUdp(resolver === '1.1.1.1' ? '9.9.9.9' : '1.1.1.1') } : {}
  if (ipv6) {
    extra.v4Literal = await dial('1.1.1.1', 443, timeoutMs)
    extra.synthesized = await lookup('ipv4only.arpa', { family: 6 }).then((found) => found.address, (error) => error.code)
  }
  if (filtered) extra.filtered = await lookup(Object.keys(filtered)[0], { family: 4 }).then((found) => found.address, (error) => error.code)
  return { blocked, control, controlMs, ...extra }
}

function probeInside (spec) {
  const out = sudo(inNamespace([process.execPath, 'scripts/ci/eth-canary-network.mjs', '--probe', JSON.stringify(spec)]))
  return JSON.parse(out.trim().split('\n').at(-1))
}

/** Packets this row's rules dropped or refused so far. */
const dropped = () => [...sudo(['nft', 'list', 'table', 'inet', TABLE], { optional: true }).matchAll(/counter packets (\d+)/g)].reduce((sum, match) => sum + Number(match[1]), 0)

const addRule = (rule) => sudo(['nft', 'add', 'rule', 'inet', TABLE, 'forward', ...rule.split(' ')])
const flushRules = () => sudo(['nft', 'flush', 'chain', 'inet', TABLE, 'forward'])

/** Runs the spec inside the namespace, calling `onLine` for every line it prints. */
function runSpec (env, onLine, assignments) {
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
    const timer = setTimeout(tearDown, ROW_TIMEOUT_MS)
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
  const started = performance.now()
  const trueNow = () => startedAt + (performance.now() - started)
  const offBy = () => Math.round(Number(sh([process.execPath, '-p', 'Date.now()'])) - trueNow() - row.clockSeconds * 1000)
  let sampler
  try {
    const resolver = upstreamResolver()
    const block = row.block ?? {}
    const drop = [...new Set([...await addressesOf(block.drop ?? []), ...(block.ips ?? [])])]
    const reject = await addressesOf(block.reject ?? [])
    const asked = ['src/main/verifier/endpoints.ts', 'src/protocols/ipfs-node/config.ts'].map((file) => readFileSync(file, 'utf8'))
    setUp(resolver, row.ipv6 === true ? await dualStack([...hostsIn(asked), ...DOH_HOSTS, CONTROL_HOST], resolver) : undefined)
    sudo(['nft', '-f', '-'], { input: ruleset({ drop, reject, udp: block.udp, resolver }) })
    if (row.filtered !== undefined) stopFilter = await startFilter({ names: row.filtered, upstream: resolver, listen: OUTER_IP, link: OUTER, resolvConf: `/etc/netns/${NS}/resolv.conf`, sudo, sh })
    if (row.netem !== undefined) slowDown(row.netem)
    const reached = probeInside({ drop, reject, udp: block.udp === true, filtered: row.filtered, ipv6: row.ipv6, resolver: row.ipv6 === true ? OUTER_V6 : resolver, timeoutMs: 4000 })
    outcome.probe = reached
    outcome.notApplied = notApplied(row, reached)
    if (outcome.notApplied !== undefined) return outcome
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
    const awayS = block.liftAfterS ?? row.gone
    if (awayS !== undefined) env.ORIVON_ETH_LIVE_ERROR_SETTLED_MS = String((awayS + 30) * 1000)
    mkdirSync(folder, { recursive: true })
    const trace = row.ipv6 === true ? join(folder, 'connect.txt') : undefined
    const assignments = []
    if (row.limit !== undefined) setUpCgroup(row.limit, { sudo, sh })
    if (row.limit !== undefined || trace !== undefined) assignments.push(standIn(join(folder, 'stand-in'), { cgroup: row.limit !== undefined, trace }))
    if (row.limit !== undefined) sampler = sampleCgroup()
    const lines = []
    const specStarted = performance.now()
    await runSpec(env, (line) => {
      lines.push(`${((performance.now() - specStarted) / 1000).toFixed(1)} ${line}`)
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
    }, assignments)
    writeFileSync(join(folder, 'lines.log'), `${lines.join('\n')}\n`)
    if (row.gone !== undefined) {
      outcome.dropped ??= dropped()
      if (!gone) outcome.notApplied = 'the page asked for no file of its own, so the network never went'
      else if (outcome.dropped === 0) outcome.notApplied = 'no packet met the outage'
    }
    if (block.liftAfterS !== undefined && (outcome.dropped ?? dropped()) === 0) outcome.notApplied = 'no packet met the outage'
    if (row.clockSeconds !== undefined) outcome.clockOffByMs.push(offBy())
    if (trace !== undefined) outcome.deadDials = deadDials(readFileSync(trace, 'utf8'))
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
    if (sampler !== undefined) {
      const { timeline, ...usage } = sampler.stop(new Map((result.processes ?? []).map(({ pid, name }) => [pid, name])))
      writeFileSync(join(folder, 'cpu.json'), JSON.stringify({ ...usage, timeline }))
      outcome.usage = usage
    }
    outcome.attempt = result.sites[0]?.attempts[0]
    outcome.blocks = blockAges({ log: result.log, state: result.settings.at(-1)?.state })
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
    console.log(JSON.stringify(await probe(JSON.parse(flag('--probe')))))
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
