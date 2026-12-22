/**
 * What can be reached from inside a row's network namespace, so that a row whose network was not made as asked is
 * reported instead of passed (eth-canary-network.mjs runs this inside the namespace).
 */
import { createSocket } from 'node:dgram'
import { lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'

function dial (address, port, timeoutMs) {
  return new Promise((done) => {
    const socket = connect({ host: address, port, family: 4 })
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
function inspected (root, controlHost) {
  return new Promise((done) => {
    const socket = tlsConnect({ host: controlHost, port: 443, servername: controlHost, ca: readFileSync(root) })
    const end = (got) => { socket.destroy(); done(got) }
    socket.setTimeout(20_000, () => end('timed out'))
    socket.once('secureConnect', () => end('inspected'))
    socket.once('error', (error) => end(error.code ?? error.message))
  })
}

/** Run inside the namespace: what can be reached from there. */
export async function probe ({ drop, reject, udp, filtered, root, resolver, timeoutMs }, controlHost) {
  const blocked = await Promise.all([...drop.map((address) => ({ address })), ...reject.map((address) => ({ address, refused: true }))]
    .map(async (entry) => ({ ...entry, got: await dial(entry.address, 443, timeoutMs) })))
  const started = performance.now()
  const control = await dial(controlHost, 443, 20_000)
  const controlMs = Math.round(performance.now() - started)
  const extra = udp ? { udpResolver: await askUdp(resolver), udpOther: await askUdp(resolver === '1.1.1.1' ? '9.9.9.9' : '1.1.1.1') } : {}
  if (filtered) extra.filtered = await lookup(Object.keys(filtered)[0], { family: 4 }).then((found) => found.address, (error) => error.code)
  if (root !== undefined) extra.inspected = await inspected(root, controlHost)
  return { blocked, control, controlMs, ...extra }
}
