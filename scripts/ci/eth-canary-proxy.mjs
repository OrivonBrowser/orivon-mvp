/**
 * The rows of a computer whose system has a proxy (eth-canary-network.mjs): a company network with one way out, or a
 * program that sets the system's proxy. The proxy (eth-canary-proxy-server.mjs) runs outside the row's namespace, the
 * system's setting is a real one in a folder of the row's own (GNOME's, or the environment's variables), and every
 * connection that leaves the namespace any other way is recorded, and refused where the proxy is the only way out.
 */
import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { SIGN_IN } from './eth-canary-proxy-server.mjs'

export const PROXY = { host: '10.213.0.1', port: 3128, socksPort: 1080, scriptPort: 8080 }
export const SCRIPT_URL = `http://${PROXY.host}:${PROXY.scriptPort}/proxy.pac`
const BYPASS = ['localhost', '127.0.0.0/8', '::1']
const DOCS = { site: 'docs.swarm.eth' }
const PORTS = 'Swarm\'s peers are on other ports than the proxy carries, and Swarm content comes only from Orivon\'s own node'
/** Who the browser's secure DNS asks, once as it starts, whether it answers: from this computer, whatever the proxy settings say. */
const SECURE_DNS = 'dns.quad9.net'

/**
 * `system` is what the computer says its proxy is, `direct` that other connections work too, `connectPorts` the only
 * ports the proxy opens a tunnel to, `auth` that it asks for a password, which the spec gives when the person would be asked.
 */
export const PROXY_ROWS = [
  { id: 'proxy-http-only', proxy: { system: 'http' } },
  { id: 'proxy-http-only-swarm', ...DOCS, proxy: { system: 'http' } },
  { id: 'proxy-http-443-only', proxy: { system: 'http', connectPorts: [443] } },
  { id: 'proxy-http-443-only-swarm', ...DOCS, proxy: { system: 'http', connectPorts: [443] }, known: PORTS },
  { id: 'proxy-socks-only', proxy: { system: 'socks' } },
  { id: 'proxy-http-open', proxy: { system: 'http', direct: true } },
  { id: 'proxy-pac-only', proxy: { system: 'script' } },
  { id: 'proxy-env', proxy: { system: 'environment' } },
  { id: 'proxy-auth', proxy: { system: 'http', auth: true } }
]

/** GNOME's proxy settings as a dconf keyfile. */
export function gnomeKeyfile (system) {
  const server = (name, port) => `\n[system/proxy/${name}]\nhost='${PROXY.host}'\nport=${port}\n`
  const top = `[system/proxy]\nmode='${system === 'script' ? 'auto' : 'manual'}'\nignore-hosts=[${BYPASS.map((host) => `'${host}'`).join(', ')}]\n`
  if (system === 'script') return `${top}autoconfig-url='${SCRIPT_URL}'\n`
  if (system === 'socks') return top + server('socks', PROXY.socksPort)
  return top + server('http', PROXY.port) + server('https', PROXY.port)
}

/** What the browser's environment gains for a row, `config` being the folder its GNOME settings are in. */
export function proxyEnvironment (system, config) {
  // npm asks its registry for a newer version by itself, which is not the browser going round a proxy.
  const quiet = ['npm_config_update_notifier=false']
  if (system === 'environment') {
    const url = `http://${PROXY.host}:${PROXY.port}`
    return [...quiet, `http_proxy=${url}`, `https_proxy=${url}`, `no_proxy=${BYPASS.join(',')}`]
  }
  return [...quiet, 'XDG_CURRENT_DESKTOP=GNOME', `XDG_CONFIG_HOME=${config}`]
}

/** The nftables rules after a row's blocks: every new connection is recorded, and refused unless `direct`. */
export const proxyRules = (from, direct) => [
  `${from} ct state new meta l4proto { tcp, udp } update @direct { ip daddr . meta l4proto . th dport }`,
  ...(direct ? [] : [`${from} meta l4proto tcp counter reject with tcp reset`, `${from} counter reject`])
]
export const DIRECT_SET = '  set direct {\n    type ipv4_addr . inet_proto . inet_service\n    flags dynamic\n    size 65535\n  }\n'

/** What `nft -j list set` printed of the set, as `{ address, protocol, port }`. */
export function directEntries (json) {
  const elements = JSON.parse(json).nftables.flatMap((item) => item.set?.elem ?? [])
  return elements.map((element) => {
    const [address, protocol, port] = (element.elem?.val ?? element).concat
    return { address, protocol: protocol === 17 ? 'udp' : protocol === 6 ? 'tcp' : protocol, port: Number(port) }
  })
}

const isEth = (host) => /\.eth\.?$/i.test(host)
const tally = (items) => [...Map.groupBy(items, (item) => item)].map(([item, all]) => [item, all.length]).sort((a, b) => b[1] - a[1])
const listed = (items, most = 8) => {
  const all = tally(items)
  return `${all.slice(0, most).map(([item, count]) => count === 1 ? item : `${item} x${count}`).join(', ')}${all.length > most ? ` and ${all.length - most} more` : ''}`
}

/**
 * What a row's proxy and its record of direct connections say. Each fails the row whether or not the page opened: `leak`,
 * a `.eth` name put to the proxy, which no `known` mark excuses; and `round`, where direct connections work, one that
 * went round it. The one question secure DNS asks its provider as the browser starts is said apart, and fails nothing.
 * @param {Array<{ via: string, host: string, port: number, said: string }>} asked the proxy's log
 * @param {Array<{ address: string, protocol: string, port: number }>} direct
 * @param {boolean} open
 * @param {(address: string) => string} [nameOf]
 */
export function proxySaid (asked, direct, open, nameOf = (address) => address) {
  const of = (said) => asked.filter((entry) => entry.said === said).map((entry) => `${entry.host}:${entry.port}`)
  const past = direct.filter((entry) => entry.port !== 53).map((entry) => `${nameOf(entry.address)} ${entry.protocol}/${entry.port}`)
  const check = past.filter((entry) => entry.startsWith(`${SECURE_DNS} `) && entry.endsWith('/443'))
  const went = past.filter((entry) => !check.includes(entry))
  const lookups = direct.filter((entry) => entry.port === 53).map((entry) => entry.address)
  const names = [...new Set(asked.filter((entry) => isEth(entry.host)).map((entry) => entry.host))]
  const note = [
    `proxy opened ${of('opened').length}${of('opened').length === 0 ? '' : ` (${listed(of('opened'))})`}`,
    ...['refused', 'password', 'failed'].flatMap((said) => of(said).length === 0 ? [] : [`${said === 'password' ? 'asked a password for' : said} ${of(said).length} (${listed(of(said))})`]),
    went.length === 0 ? 'nothing tried to go round it' : `${open ? 'went round it' : 'tried to go round it, and was refused'}: ${listed(went)}`,
    ...(check.length === 0 ? [] : [`secure DNS's own check ${open ? 'sent past it' : 'tried past it'}: ${listed(check)}`]),
    ...(lookups.length === 0 ? [] : [`plain DNS ${open ? 'sent past it' : 'tried past it'}: ${listed(lookups, 4)}`])
  ].join('; ')
  return {
    note,
    ...(names.length === 0 ? {} : { leak: `the proxy was asked for ${names.join(', ')}` }),
    ...(!open || went.length === 0 ? {} : { round: `${new Set(went).size} destinations were reached round the proxy` })
  }
}

/** What the probe inside the namespace found; `undefined` says the network and the setting are as the row asks. */
export function proxyNotApplied ({ proxy }, probe) {
  const wanted = proxy.auth === true ? 'HTTP/1.1 407' : proxy.system === 'socks' ? 'socks 0' : 'HTTP/1.1 200'
  if (probe.proxied !== wanted) return `through the proxy: ${probe.proxied}, not ${wanted}`
  const direct = proxy.direct === true ? 'connected' : 'ECONNREFUSED'
  if (probe.direct !== direct) return `a direct connection: ${probe.direct}, not ${direct}`
  if (proxy.direct !== true && probe.lookup === 'answered') return 'DNS answers without the proxy'
  const setting = proxy.system === 'environment' ? probe.environment : probe.gnome
  const expected = proxy.system === 'environment' ? `http://${PROXY.host}:${PROXY.port}` : proxy.system === 'script' ? 'auto' : 'manual'
  return setting === expected ? undefined : `the system's setting reads ${setting}, not ${expected}`
}

/** One exchange with the proxy: what it answers to `send`, cut to what says how it went. */
function exchange (port, send, read) {
  return new Promise((done) => {
    const socket = connect({ host: PROXY.host, port })
    let held = Buffer.alloc(0)
    const end = (got) => { socket.destroy(); done(got) }
    socket.setTimeout(20_000, () => end('timed out'))
    socket.once('error', (error) => end(error.code ?? error.message))
    socket.once('connect', () => socket.write(send[0]))
    socket.on('data', (chunk) => {
      held = Buffer.concat([held, chunk])
      const got = read(held, (next) => socket.write(next))
      if (got !== undefined) end(got)
    })
  })
}

/** Run inside the namespace: that the proxy answers, that the other way is as asked, and that the setting reads. */
export async function probeProxy ({ proxy, control }) {
  const name = Buffer.from(control)
  const proxied = proxy.system === 'socks'
    ? await exchange(PROXY.socksPort, [Buffer.from([5, 1, 0])], (held, write) => {
      if (held.length === 2) write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([1, 0xbb])]))
      return held.length >= 12 ? `socks ${held[3]}` : undefined
    })
    : await exchange(PROXY.port, [`CONNECT ${control}:443 HTTP/1.1\r\nHost: ${control}:443\r\n\r\n`], (held) => /^HTTP\/1\.1 \d+/.exec(held.toString('latin1'))?.[0])
  const direct = await new Promise((done) => {
    const socket = connect({ host: '1.1.1.1', port: 443 })
    const end = (got) => { socket.destroy(); done(got) }
    socket.setTimeout(8000, () => end('timed out'))
    socket.once('connect', () => end('connected'))
    socket.once('error', (error) => end(error.code ?? error.message))
  })
  const resolved = await lookup(control).then(() => 'answered', (error) => error.code)
  const read = proxy.system === 'environment' ? undefined : await new Promise((done) => {
    const child = spawn('gsettings', ['get', 'org.gnome.system.proxy', 'mode'], { stdio: ['ignore', 'pipe', 'inherit'] })
    let said = ''
    child.stdout.on('data', (chunk) => { said += chunk })
    child.once('error', (error) => done(error.code))
    child.once('close', () => done(said.trim().replaceAll("'", '')))
  })
  return { proxied, direct, lookup: resolved, gnome: read, environment: process.env.https_proxy }
}

// Everything below changes the computer.

/**
 * The setting and the proxy of one row, started before its probe.
 * @returns the environment's assignments, `reset` (forget what the probe did) and `end`, which stops the proxy and says what it saw.
 */
export async function startRowProxy ({ row, folder, sudo, sh }) {
  const { system, direct, connectPorts, auth } = row.proxy
  const config = join(folder, 'config')
  const log = join(folder, 'proxy.jsonl')
  mkdirSync(join(config, 'dconf'), { recursive: true })
  writeFileSync(log, '')
  if (system !== 'environment') {
    const keyfiles = join(folder, 'keyfiles')
    mkdirSync(keyfiles, { recursive: true })
    writeFileSync(join(keyfiles, '00-proxy'), gnomeKeyfile(system))
    sh(['dconf', 'compile', join(config, 'dconf', 'user'), keyfiles])
  }
  const child = spawn(process.execPath, ['scripts/ci/eth-canary-proxy-server.mjs', JSON.stringify({ ...PROXY, listen: PROXY.host, connectPorts, auth, log })], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((done, fail) => {
    child.stdout.once('data', done)
    child.once('close', (status) => { fail(new Error(`the proxy ended at once (${status})`)) })
  })
  return {
    assignments: [...proxyEnvironment(system, config), ...(auth === true ? [`ORIVON_ETH_LIVE_PROXY_SIGN_IN=${SIGN_IN}`] : [])],
    reset: () => {
      writeFileSync(log, '')
      sudo(['nft', 'flush', 'set', 'inet', 'ethnet', 'direct'])
    },
    stop: () => { child.kill() },
    end: async (hosts) => {
      child.kill()
      const asked = readFileSync(log, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line))
      const entries = directEntries(sudo(['nft', '-j', 'list', 'set', 'inet', 'ethnet', 'direct']))
      writeFileSync(join(folder, 'direct.json'), JSON.stringify(entries, null, 2))
      // An address is named from the hosts Orivon is known to ask and those the proxy was asked for.
      const names = new Map()
      await Promise.all([...new Set([...hosts, ...asked.map((entry) => entry.host)])].map(async (host) => {
        for (const { address } of await lookup(host, { all: true }).catch(() => [])) names.set(address, host)
      }))
      const said = proxySaid(asked, entries, direct === true, (address) => names.get(address) ?? address)
      return asked.some((entry) => entry.via !== 'script')
        ? said
        : { ...said, unasked: 'the proxy was asked for nothing: the system\'s setting was not read' }
    }
  }
}
