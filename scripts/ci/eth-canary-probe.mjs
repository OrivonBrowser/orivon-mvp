/**
 * What can be reached from inside a row's namespace (eth-canary-network.mjs runs this there before the load): a row
 * whose blocks did not take must say so, never pass.
 */
import { createSocket } from 'node:dgram'
import { Resolver, lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { probeCap } from './eth-canary-cap.mjs'
import { CLOSED_PORT } from './eth-canary-ports.mjs'

/** A server no row blocks. */
export const CONTROL_HOST = 'github.com'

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

/** `inspected` when a connection to the control host is answered with a certificate under `root`. */
function inspected (root) {
  return new Promise((done) => {
    const socket = tlsConnect({ host: CONTROL_HOST, port: 443, servername: CONTROL_HOST, ca: readFileSync(root) })
    const end = (got) => { socket.destroy(); done(got) }
    socket.setTimeout(20_000, () => end('timed out'))
    socket.once('secureConnect', () => end('inspected'))
    socket.once('error', (error) => end(error.code ?? error.message))
  })
}

/** Run inside the namespace: what can be reached from there. */
export async function probe ({ drop, reject, udp, webPortsOnly, filtered, ipv6, root, cap, resolver, timeoutMs }) {
  const blocked = await Promise.all([...drop.map((address) => ({ address })), ...reject.map((address) => ({ address, refused: true }))]
    .map(async (entry) => ({ ...entry, got: await dial(entry.address, 443, timeoutMs) })))
  const started = performance.now()
  const control = await dial(CONTROL_HOST, 443, 20_000, ipv6 ? 6 : 4)
  const controlMs = Math.round(performance.now() - started)
  const extra = udp ? { udpResolver: await askUdp(resolver), udpOther: await askUdp(resolver === '1.1.1.1' ? '9.9.9.9' : '1.1.1.1') } : {}
  if (webPortsOnly !== undefined) extra.closedPort = await dial(CONTROL_HOST, CLOSED_PORT, timeoutMs)
  if (ipv6) {
    extra.v4Literal = await dial('1.1.1.1', 443, timeoutMs)
    extra.synthesized = await lookup('ipv4only.arpa', { family: 6 }).then((found) => found.address, (error) => error.code)
  }
  if (filtered) extra.filtered = await lookup(Object.keys(filtered)[0], { family: 4 }).then((found) => found.address, (error) => error.code)
  if (root !== undefined) extra.inspected = await inspected(root)
  if (cap !== undefined) extra.capped = await probeCap(cap)
  return { blocked, control, controlMs, ...extra }
}

/** Every IPv4 address a runner and the public resolvers give for `hosts`: what a row's block names. */
export async function addressesOf (hosts) {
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
