// The stand-in for the build's own tunnel package that the specs of the core's tunnels run: an ordinary tunnel integration, served in place of the packet of the
// same folder (`swap`, `src/main/preinstalled/listed.ts`), whose page hands every connection to a control server in the spec's own process. The server connects to
// local servers named by a file the spec writes, read again at each connection, and logs what it is asked, so the log says what went where.
//
// What a spec writes into that file: `log` (the file to append to), `targets` (name:port to a local address), `failStart`, `failFirstSetups` (how many setups fail before
// one comes up), `startDelayMs` (how long a tunnel takes to come up), `hangFirstSetups` (how many setups never answer, which are given up on after 30 seconds),
// `hangConnect` (a stream that never opens) and `missingNames` (names that do not exist; a name that does exist but has no `targets` entry fails to open).
// Lines: `up <client>`, `tcp <client> <name>:<port>`, `udp <client> <name>:<port>`, the client being the isolation name the browser gave.
import { createSocket } from 'node:dgram'
import { appendFileSync, readFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../apps/integrations/site-files.mjs'
import { listFixtureSite, writeListing } from '../integrations/preinstalled-support.js'

const ROOT = fileURLToPath(new URL('../apps/integrations/stand-in-tunnel/files/', import.meta.url))
const SITE = 'nym.orivon.eth'
/** How long a setup that never answers is waited for before the next one. */
const HUNG_SETUP_MS = 30_000
const SETUP_ATTEMPTS = 3

interface Config {
  readonly log: string
  readonly targets: Readonly<Record<string, { readonly host: string, readonly port: number }>>
  readonly failStart?: boolean
  readonly failFirstSetups?: number
  readonly startDelayMs?: number
  readonly hangFirstSetups?: number
  readonly hangConnect?: boolean
  readonly missingNames?: readonly string[]
}

export interface StandInTunnel {
  /** The environment a launch is given so it adds the stand-in as the build's tunnel package. */
  readonly env: Readonly<Record<string, string>>
  readonly close: () => Promise<void>
}

export interface StandInOptions {
  /** A package whose page never offers a tunnel, as one whose files are missing. */
  readonly broken?: boolean
  /** Adds the stand-in beside the build's own packets, under the folder `stand-in`, where the build carries no tunnel package to swap. */
  readonly alongside?: boolean
  /** Takes the step that closes the stand-in, run with the spec's other cleanups. */
  readonly cleanups?: Array<() => Promise<void> | void>
}

const sleep = async (ms: number): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, ms) }) }

/** One stand-in for each file a spec writes: a profile launched again finds the address its pinned page was given. */
const made = new Map<string, Promise<StandInTunnel>>()

export async function standInTunnel (configFile: string, options: StandInOptions = {}): Promise<StandInTunnel> {
  const held = made.get(configFile)
  if (held !== undefined) return await held
  const built = build(configFile, options)
  made.set(configFile, built)
  const stand = await built
  options.cleanups?.push(async () => { made.delete(configFile); await stand.close() })
  return stand
}

async function build (configFile: string, options: StandInOptions): Promise<StandInTunnel> {
  const config = (): Config => JSON.parse(readFileSync(configFile, 'utf8')) as Config
  const log = (line: string): void => { appendFileSync(config().log, `${line}\n`) }
  const tunnels = new Map<string, Promise<boolean>>()
  const open = new Set<Socket>()
  const udps = new Set<ReturnType<typeof createSocket>>()
  let setups = 0

  /** Brings the tunnel of `client` up, trying again as the real one does; false when it cannot. */
  const setup = async (client: string): Promise<boolean> => {
    for (let attempt = 0; attempt < SETUP_ATTEMPTS; attempt += 1) {
      if (config().failStart === true) return false
      const number = ++setups
      const failing = config().failFirstSetups ?? 0
      if (number <= failing) continue
      if (number <= failing + (config().hangFirstSetups ?? 0)) { await sleep(HUNG_SETUP_MS); continue }
      await sleep(config().startDelayMs ?? 0)
      log(`up ${client}`)
      return true
    }
    return false
  }
  const up = async (client: string): Promise<boolean> => {
    const running = tunnels.get(client) ?? setup(client)
    tunnels.set(client, running)
    const came = await running
    if (!came) tunnels.delete(client)
    return came
  }

  const serveTcp = async (socket: Socket, client: string, name: string, port: number): Promise<void> => {
    if (!await up(client)) { socket.end('err unreachable\n'); return }
    if (config().hangConnect === true) return
    if ((config().missingNames ?? []).includes(name)) { socket.end('err notFound\n'); return }
    const target = config().targets[`${name}:${String(port)}`]
    if (target === undefined) { socket.end('err unreachable\n'); return }
    log(`tcp ${client} ${name}:${String(port)}`)
    const far = connect(target.port, target.host)
    open.add(far)
    far.on('error', () => { socket.destroy() })
    far.on('close', () => { open.delete(far) })
    socket.on('close', () => { far.destroy() })
    far.once('connect', () => { socket.write('ok\n'); socket.pipe(far); far.pipe(socket) })
  }

  const serveUdp = async (socket: Socket, client: string, first: Buffer): Promise<void> => {
    if (!await up(client)) { socket.end('err unreachable\n'); return }
    const udp = createSocket('udp4')
    udps.add(udp)
    socket.on('close', () => { udps.delete(udp); udp.close() })
    socket.write('ok\n')
    let asked: { address: string, port: number } | undefined
    udp.on('message', (data) => { if (asked !== undefined) socket.write(`${JSON.stringify({ data: data.toString('base64'), ...asked })}\n`) })
    let held = first
    const send = (chunk: Buffer): void => {
      held = Buffer.concat([held, chunk])
      for (let at = held.indexOf(10); at >= 0; at = held.indexOf(10)) {
        const { data, address, port } = JSON.parse(held.subarray(0, at).toString()) as { data: string, address: string, port: number }
        held = held.subarray(at + 1)
        const target = config().targets[`${address}:${String(port)}`]
        if (target === undefined) continue
        log(`udp ${client} ${address}:${String(port)}`)
        asked = { address, port }
        udp.send(Buffer.from(data, 'base64'), target.port, target.host)
      }
    }
    socket.on('data', send)
    send(Buffer.alloc(0))
  }

  const server = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => { open.delete(socket) })
    let head = Buffer.alloc(0)
    const read = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk])
      const at = head.indexOf(10)
      if (at < 0) return
      socket.off('data', read)
      socket.pause()
      const asked = JSON.parse(head.subarray(0, at).toString()) as { kind: 'tcp' | 'udp', host: string, port: number, isolation: string }
      const rest = head.subarray(at + 1)
      if (rest.length > 0) socket.unshift(rest)
      const served = asked.kind === 'tcp' ? serveTcp(socket, asked.isolation, asked.host, asked.port) : serveUdp(socket, asked.isolation, Buffer.alloc(0))
      served.then(() => { socket.resume() }, () => { socket.destroy() })
    }
    socket.on('data', read)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const control = `127.0.0.1:${String((server.address() as AddressInfo).port)}`

  const folder = options.alongside === true ? 'stand-in' : 'nym'
  const files = siteFiles(ROOT)
  files['tunnel.js'] = options.broken === true ? '' : files['tunnel.js']!.replace('__CONTROL__', JSON.stringify({ host: '127.0.0.1', port: (server.address() as AddressInfo).port }))
  files['.well-known/orivon.json'] = JSON.stringify({
    orivonApiVersion: 0,
    id: `orivon.${folder}`,
    name: 'Nym',
    version: '1.0.0',
    entry: 'index.html',
    assets: Object.keys(files).filter((path) => path !== 'index.html'),
    capabilities: {},
    integrations: [{ type: 'tunnel', id: 'nym', name: 'Nym', kinds: ['tcp', 'udp'], entry: 'index.html', capabilities: connectCapabilities(control) }]
  })
  const fixture = await listFixtureSite(options.alongside === true ? 'stand-in.example' : SITE, ['nym'], files, { kind: 'fixed' }, folder)
  const listed = { ...fixture, site: { ...fixture.site, starts: { nym: { active: true as const } } } }
  const listing = options.alongside === true ? writeListing([], [listed], undefined, true) : writeListing([], undefined, [listed])

  return {
    env: listing.env,
    close: async () => {
      listing.dispose()
      for (const udp of udps) udp.close()
      udps.clear()
      for (const socket of open) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}
