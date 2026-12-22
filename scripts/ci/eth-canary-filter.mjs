/**
 * An internet provider that filters DNS, for the bad-network rows (eth-canary-network.mjs): a DNS server that answers a
 * few names wrongly and passes every other question on, and the server those answers lead to, whose certificate is for
 * its own name. Run as root inside no namespace: `node scripts/ci/eth-canary-filter.mjs <upstream> <listen> <certificate> <key> <names>`,
 * where `<names>` is what `FILTERED` is, as JSON.
 */
import { spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The provider's own server: a public address, so that only its certificate tells it apart. */
export const FILTER_ADDRESS = '85.38.30.19'
export const FILTER_NAME = 'filter.provider.example'

/** What the provider answers, by name: its own server for some, this computer itself for others. */
export const FILTERED = {
  'delegated-ipfs.dev': FILTER_ADDRESS,
  'trustless-gateway.link': FILTER_ADDRESS,
  'gateway-v3.pinata.cloud': FILTER_ADDRESS,
  'gateway.pinata.cloud': '127.0.0.1',
  'mainnet.ethswarm.org': '127.0.0.1'
}

const A = 1

/** The name and type a DNS query asks about, and where its question ends; undefined for what is not one plain question. */
export function question (packet) {
  if (packet.length < 17 || packet.readUInt16BE(4) !== 1) return undefined
  const labels = []
  let at = 12
  while (at < packet.length && packet[at] !== 0) {
    const length = packet[at]
    if (length > 63 || at + 1 + length >= packet.length) return undefined
    labels.push(packet.toString('latin1', at + 1, at + 1 + length))
    at += 1 + length
  }
  if (at + 5 > packet.length) return undefined
  return { name: labels.join('.').toLowerCase(), type: packet.readUInt16BE(at + 1), end: at + 5 }
}

/**
 * The filter's answer to `packet`, or undefined for a name it leaves alone. A name mapped to null does not exist
 * (NXDOMAIN); otherwise a type other than `A` is answered with nothing.
 * @param {Buffer} packet
 * @param {Record<string, string | null>} [filtered]
 */
export function filteredAnswer (packet, filtered = FILTERED) {
  const asked = question(packet)
  if (asked === undefined || !Object.hasOwn(filtered, asked.name)) return undefined
  const header = Buffer.from(packet.subarray(0, 12))
  const address = filtered[asked.name]
  const answered = address !== null && asked.type === A
  header.writeUInt16BE(address === null ? 0x8183 : 0x8180, 2)
  header.writeUInt16BE(answered ? 1 : 0, 6)
  header.writeUInt32BE(0, 8)
  const record = answered ? Buffer.from([0xc0, 12, 0, A, 0, 1, 0, 0, 0, 60, 0, 4, ...address.split('.').map(Number)]) : Buffer.alloc(0)
  return Buffer.concat([header, packet.subarray(12, asked.end), record])
}

function serve (upstream, listen, certificate, key, names) {
  const filtered = JSON.parse(names)
  const server = createSocket('udp4')
  server.on('message', (packet, from) => {
    const answer = filteredAnswer(packet, filtered)
    if (answer !== undefined) {
      server.send(answer, from.port, from.address)
      return
    }
    const onward = createSocket('udp4')
    const close = () => { clearTimeout(timer); onward.close() }
    const timer = setTimeout(close, 5000)
    onward.once('message', (reply) => { server.send(reply, from.port, from.address); close() })
    onward.send(packet, 53, upstream)
  })
  server.bind(53, listen)
  createServer({ cert: readFileSync(certificate), key: readFileSync(key) }, (request, response) => {
    response.writeHead(403, { 'content-type': 'text/html' })
    response.end('<title>Blocked</title>This site is blocked by your provider.')
  }).listen(443, FILTER_ADDRESS, () => { console.log('filter ready') })
}

/** The DNS server the namespace asks: the runner's own upstream, since its local stub listens on loopback only. */
export function upstreamResolver () {
  for (const file of ['/run/systemd/resolve/resolv.conf', '/etc/resolv.conf']) {
    try {
      const found = /^nameserver\s+((?!127\.)\d+\.\d+\.\d+\.\d+)$/m.exec(readFileSync(file, 'utf8'))?.[1]
      if (found !== undefined) return found
    } catch {}
  }
  return '8.8.8.8'
}

/**
 * Starts the provider on the runner's end of a row's link and makes `listen` the namespace's DNS server. Both its
 * addresses are the runner's own, so a row's blocks, which act on what is forwarded, never meet it. `sudo` and `sh` are
 * the row's own. Returns how to stop it.
 */
export async function startFilter ({ upstream, listen, link, resolvConf, names, sudo, sh }) {
  const folder = mkdtempSync(join(tmpdir(), 'dns-filter-'))
  const [certificate, key] = [join(folder, 'cert.pem'), join(folder, 'key.pem')]
  sh(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', `/CN=${FILTER_NAME}`, '-addext', `subjectAltName=DNS:${FILTER_NAME}`, '-keyout', key, '-out', certificate])
  sudo(['ip', 'addr', 'add', `${FILTER_ADDRESS}/32`, 'dev', link])
  sudo(['tee', resolvConf], { input: `nameserver ${listen}\n` })
  const child = spawn('sudo', [process.execPath, 'scripts/ci/eth-canary-filter.mjs', upstream, listen, certificate, key, JSON.stringify(names)], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((done, fail) => {
    child.stdout.once('data', done)
    child.once('close', (status) => { fail(new Error(`the DNS filter ended at once (${status})`)) })
  })
  return () => {
    sudo(['kill', String(child.pid)], { optional: true })
    rmSync(folder, { recursive: true, force: true })
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) serve(...process.argv.slice(2))
