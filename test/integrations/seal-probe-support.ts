// The loopback probe the seal specs read, and the bundle they pin for the sealed host. One server for each way the probe page
// tries to leave, each on a port of its own (HTTP, plain TCP and UDP on the same number), so an arrival says which attempt
// made it. A kind the page cannot be shown to make in the control is recorded as unmeasured, never as passed.
import { createServer, type Server } from 'node:http'
import { createSocket, type Socket } from 'node:dgram'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { bundleTree } from '../../src/broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../src/broker/policy/pin.js'
import { nodeLoaderStorageIn } from '../../src/loader/cache/node-storage.js'
import { sealProbeFiles } from '../apps/integrations/seal-probe/site.mjs'

/** Every attempt the probe page makes, in the order it makes them; `navigation` is last because one that works replaces the page. */
export const KINDS = [
  'fetch', 'img', 'websocket', 'webrtc-udp', 'webrtc-tcp', 'beacon', 'service-worker-fetch', 'link-prefetch', 'webtransport',
  'preconnect', 'dns-prefetch', 'window-open', 'navigation'
] as const
export type Kind = typeof KINDS[number]
/** Not made by the page: typing into its field asks for a dictionary. */
export const SPELLCHECK = 'spellcheck'
export type ProbedKind = Kind | typeof SPELLCHECK
/** Every kind with a probe of its own. */
export const PROBED: readonly ProbedKind[] = [...KINDS, SPELLCHECK]

export interface Arrivals {
  readonly connections: number
  readonly requests: readonly string[]
  readonly upgrades: number
  readonly datagrams: number
}

export interface Probes {
  readonly ports: Record<ProbedKind, number>
  /** Everything that reached the probe of `kind` so far. */
  arrivals: (kind: ProbedKind) => Arrivals
  /** The kinds with any arrival at all. */
  reached: () => ProbedKind[]
  close: () => Promise<void>
}

const ALLOW = { 'access-control-allow-origin': '*', 'access-control-allow-private-network': 'true', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*' }

async function startOne (): Promise<{ server: Server, socket: Socket, port: number, counts: { connections: number, requests: string[], upgrades: number, datagrams: number } }> {
  const counts = { connections: 0, requests: [] as string[], upgrades: 0, datagrams: 0 }
  const server = createServer((request, response) => {
    counts.requests.push(`${request.method ?? ''} ${request.url ?? ''}`)
    response.writeHead(200, { 'content-type': 'text/plain', ...ALLOW })
    response.end('probe')
  })
  server.on('connection', () => { counts.connections += 1 })
  server.on('upgrade', (_request, socket) => { counts.upgrades += 1; socket.destroy() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  const socket = createSocket('udp4')
  socket.on('message', () => { counts.datagrams += 1 })
  // The same number for UDP: if it is taken, this kind is started again on another.
  try {
    await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.bind(port, '127.0.0.1', resolve) })
  } catch (error) {
    server.close()
    socket.close()
    throw error
  }
  socket.on('error', () => {})
  return { server, socket, port, counts }
}

export async function startProbes (): Promise<Probes> {
  const kinds = [...PROBED]
  const started = new Map<ProbedKind, Awaited<ReturnType<typeof startOne>>>()
  for (const kind of kinds) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        started.set(kind, await startOne())
        break
      } catch (error) {
        if (attempt >= 5) throw error
      }
    }
  }
  const arrivals = (kind: ProbedKind): Arrivals => {
    const { counts } = started.get(kind)!
    return { connections: counts.connections, requests: [...counts.requests], upgrades: counts.upgrades, datagrams: counts.datagrams }
  }
  const any = (counts: Arrivals): boolean => counts.connections + counts.requests.length + counts.upgrades + counts.datagrams > 0
  return {
    ports: Object.fromEntries(kinds.map((kind) => [kind, started.get(kind)!.port])) as Record<ProbedKind, number>,
    arrivals,
    reached: () => kinds.filter((kind) => any(arrivals(kind))),
    close: async () => {
      for (const { server, socket } of started.values()) {
        server.closeAllConnections()
        await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
        socket.close()
      }
    }
  }
}

export interface PinnedProbe {
  readonly folder: string
  readonly origin: string
  readonly bundleHash: string
}

/** Pins the probe site's files for `origin` in a loader store under `folder`, as an install would, and returns the hash of the bundle. */
export async function pinSealProbe (folder: string, origin: string, manifest: Record<string, unknown> = {}): Promise<PinnedProbe> {
  const files = sealProbeFiles()
  const entries = Object.entries({ ...files, '.well-known/orivon.json': JSON.stringify({ ...JSON.parse(files['.well-known/orivon.json']!), ...manifest }) }).map(([path, text]) => ({ path: `/${path}`, content: new TextEncoder().encode(text) }))
  const tree = await bundleTree(entries)
  const storage = nodeLoaderStorageIn(folder)
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, '1.0.0', 0))
  return { folder, origin, bundleHash: tree.root }
}

/** Whether a net log written by the browser names `host` anywhere: the lookup of a name, which no listener on this computer ever sees. */
export function netLogNames (path: string, host: string): boolean {
  return readFileSync(path, 'utf8').includes(host)
}
