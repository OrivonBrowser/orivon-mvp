/**
 * An antivirus or company proxy that inspects HTTPS, for the bad-network rows (eth-canary-network.mjs): every TCP
 * connection the namespace opens to port 443 is answered with a certificate made on the spot for the name asked,
 * signed by a test root, and the plain text goes on to the server it was meant for. What is not TLS with a name in it
 * (a peer on 443, a connection to a bare address) is passed through untouched. Run as root on the runner:
 * `node scripts/ci/eth-canary-inspect.mjs <folder> <listen> <port>`; the folder holds `root.pem` and `root.key`.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect as netConnect, createServer as netServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { connect as tlsConnect, createServer as tlsServer } from 'node:tls'

export const ROOT_NAME = 'Orivon canary inspection root'
export const INSPECT_PORT = 8443
/** Where the root is put for the system (Node reads it there) and the name it has in Chromium's own store. */
const SYSTEM_FILE = '/usr/local/share/ca-certificates/orivon-canary-inspection.crt'

/**
 * The name and the protocols a ClientHello asks for, read from the first bytes of a connection: `more` until the whole
 * record is there, undefined for what is not a TLS ClientHello.
 * @param {Buffer} bytes
 * @returns {'more' | { name: string | undefined, protocols: string[] } | undefined}
 */
export function clientHello (bytes) {
  if (bytes.length > 0 && bytes[0] !== 0x16) return undefined
  if (bytes.length < 5) return 'more'
  // The handshake may be split over several records; their payloads are one message.
  const parts = []
  let at = 0
  let size = 0
  let wanted = 4
  while (size < wanted) {
    if (bytes.length < at + 5) return 'more'
    if (bytes[at] !== 0x16) return undefined
    const length = bytes.readUInt16BE(at + 3)
    if (length === 0 || length > 16_640) return undefined
    if (bytes.length < at + 5 + length) return 'more'
    parts.push(bytes.subarray(at + 5, at + 5 + length))
    size += length
    at += 5 + length
    const message = Buffer.concat(parts)
    if (message.length >= 4) wanted = 4 + message.readUIntBE(1, 3)
  }
  const hello = Buffer.concat(parts).subarray(0, wanted)
  if (hello[0] !== 1) return undefined
  try {
    let pos = 4 + 2 + 32
    pos += 1 + hello[pos]
    pos += 2 + hello.readUInt16BE(pos)
    pos += 1 + hello[pos]
    const end = pos + 2 + hello.readUInt16BE(pos)
    pos += 2
    let name
    const protocols = []
    while (pos + 4 <= end) {
      const type = hello.readUInt16BE(pos)
      const length = hello.readUInt16BE(pos + 2)
      const body = hello.subarray(pos + 4, pos + 4 + length)
      if (type === 0 && body.length > 5) name = body.toString('latin1', 5, 5 + body.readUInt16BE(3))
      if (type === 16) for (let i = 2; i < body.length; i += 1 + body[i]) protocols.push(body.toString('latin1', i + 1, i + 1 + body[i]))
      pos += 4 + length
    }
    return { name, protocols }
  } catch {
    return undefined
  }
}

const openssl = (args) => { execFileSync('openssl', args, { stdio: 'pipe' }) }

/** A test root in `folder`: `root.pem` and `root.key`. */
export function makeRoot (folder) {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', `/CN=${ROOT_NAME}`,
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-keyout', join(folder, 'root.key'), '-out', join(folder, 'root.pem')])
}

function serve (folder, listen, port) {
  const root = { pem: join(folder, 'root.pem'), key: join(folder, 'root.key') }
  const leafKey = join(folder, 'leaf.key')
  openssl(['genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', leafKey])
  const certificates = new Map()
  const certificateFor = (name) => {
    let made = certificates.get(name)
    if (made === undefined) {
      const out = join(folder, `leaf-${certificates.size}.pem`)
      openssl(['req', '-x509', '-key', leafKey, '-CA', root.pem, '-CAkey', root.key, '-days', '14', '-subj', '/CN=inspected',
        '-addext', `subjectAltName=DNS:${name}`, '-addext', 'basicConstraints=CA:FALSE', '-addext', 'extendedKeyUsage=serverAuth', '-out', out])
      made = { cert: Buffer.concat([readFileSync(out), readFileSync(root.pem)]), key: readFileSync(leafKey) }
      certificates.set(name, made)
    }
    return made
  }
  /** One TLS server a name and protocol, on loopback; a connection to it is paired with its upstream by port. */
  const servers = new Map()
  const waiting = new Map()
  const serverFor = async (name, protocol) => {
    const id = `${name} ${protocol}`
    let made = servers.get(id)
    if (made === undefined) {
      made = new Promise((done) => {
        const server = tlsServer({ ...certificateFor(name), ...(protocol === '' ? {} : { ALPNProtocols: [protocol] }) }, (client) => {
          const upstream = waiting.get(client.remotePort)
          waiting.delete(client.remotePort)
          if (upstream === undefined) { client.destroy(); return }
          client.on('error', () => upstream.destroy())
          upstream.on('error', () => client.destroy())
          client.pipe(upstream)
          upstream.pipe(client)
        })
        server.on('tlsClientError', () => {})
        server.listen(0, '127.0.0.1', () => done(server.address().port))
      })
      servers.set(id, made)
    }
    return await made
  }
  /** Where the connection was going, from the kernel's table: the address the NAT rule replaced. */
  const destinationOf = (socket) => {
    const out = execFileSync('conntrack', ['-L', '-p', 'tcp', '--orig-src', socket.remoteAddress, '--orig-port-src', String(socket.remotePort)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return /\bdst=(\d+\.\d+\.\d+\.\d+)/.exec(out)?.[1]
  }
  const pass = (client, address, first) => {
    const upstream = netConnect({ host: address, port: 443 }, () => { upstream.write(first); client.pipe(upstream); upstream.pipe(client); client.resume() })
    upstream.on('error', () => client.destroy())
    client.on('close', () => upstream.destroy())
  }
  const inspect = (client, address, hello, first) => {
    const upstream = tlsConnect({ host: address, port: 443, servername: hello.name, ...(hello.protocols.length === 0 ? {} : { ALPNProtocols: hello.protocols }) })
    upstream.on('error', (error) => { console.error(`[inspect] ${hello.name}: ${error.code ?? error.message}`); client.destroy() })
    client.on('close', () => upstream.destroy())
    upstream.once('secureConnect', async () => {
      const at = await serverFor(hello.name, upstream.alpnProtocol || '')
      const inner = netConnect({ host: '127.0.0.1', port: at }, () => {
        waiting.set(inner.localPort, upstream)
        inner.write(first)
        client.pipe(inner)
        inner.pipe(client)
        client.resume()
      })
      inner.on('error', () => client.destroy())
      client.on('close', () => inner.destroy())
    })
  }
  netServer((client) => {
    client.on('error', () => client.destroy())
    let first = Buffer.alloc(0)
    const onData = (chunk) => {
      first = Buffer.concat([first, chunk])
      const hello = clientHello(first)
      if (hello === 'more') return
      client.off('data', onData)
      client.pause()
      try {
        const address = destinationOf(client)
        if (address === undefined) { client.destroy(); return }
        const inspected = hello?.name !== undefined && !hello.protocols.includes('libp2p')
        if (inspected) inspect(client, address, hello, first)
        else pass(client, address, first)
      } catch (error) {
        console.error(`[inspect] ${error.message}`)
        client.destroy()
      }
    }
    client.on('data', onData)
  }).listen(Number(port), listen, () => { console.log('inspector ready') })
}

/**
 * Starts the inspector on the runner's end of a row's link. `trusted` puts its root in the runner's system store and in
 * Chromium's, as such a program installs it. Returns the root's file and how to stop it.
 */
export async function startInspector ({ listen, link, trusted, sudo, sh }) {
  const folder = mkdtempSync(join(tmpdir(), 'inspect-'))
  makeRoot(folder)
  const certificate = join(folder, 'root.pem')
  const nss = `sql:${join(process.env.HOME, '.pki', 'nssdb')}`
  if (trusted) {
    sudo(['cp', certificate, SYSTEM_FILE])
    sudo(['update-ca-certificates'])
    sh(['mkdir', '-p', nss.slice(4)])
    sh(['certutil', '-d', nss, '-A', '-t', 'C,,', '-n', ROOT_NAME, '-i', certificate])
  }
  // Port 443 of the namespace goes to the inspector. HTTP/3 is refused, as inspecting programs refuse it.
  const nat = `table ip ethnet_nat {\n  chain prerouting {\n    type nat hook prerouting priority -110; policy accept;\n    iifname "${link}" tcp dport 443 dnat to ${listen}:${INSPECT_PORT}\n  }\n}\n`
  const udp = `table inet ethnet_udp {\n  chain forward {\n    type filter hook forward priority -20; policy accept;\n    iifname "${link}" udp dport 443 reject\n  }\n}\n`
  sudo(['nft', '-f', '-'], { input: nat + udp })
  sudo(['iptables', '-I', 'INPUT', '-i', link, '-j', 'ACCEPT'])
  const child = spawn('sudo', [process.execPath, 'scripts/ci/eth-canary-inspect.mjs', folder, listen, String(INSPECT_PORT)], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((done, fail) => {
    child.stdout.once('data', done)
    child.once('close', (status) => { fail(new Error(`the inspector ended at once (${status})`)) })
  })
  return {
    certificate,
    stop: () => {
      sudo(['pkill', '-f', `eth-canary-inspect.mjs ${folder}`], { optional: true })
      sudo(['nft', 'delete', 'table', 'ip', 'ethnet_nat'], { optional: true })
      sudo(['nft', 'delete', 'table', 'inet', 'ethnet_udp'], { optional: true })
      sudo(['iptables', '-D', 'INPUT', '-i', link, '-j', 'ACCEPT'], { optional: true })
      if (trusted) {
        sudo(['rm', '-f', SYSTEM_FILE])
        sudo(['update-ca-certificates', '--fresh'], { optional: true })
        sh(['certutil', '-d', nss, '-D', '-n', ROOT_NAME], { optional: true })
      }
      sudo(['rm', '-rf', folder], { optional: true })
      rmSync(folder, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) serve(...process.argv.slice(2))
