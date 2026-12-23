// A local node's work, apart from the process it runs in: the data directory,
// the component, and the readiness reports. The kind says what is its own (its
// arguments, its config files, how it is ready); entry.ts gives this the
// parent port, and a test gives it a directory and a recorder.

import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { InputStream, OutputStream } from '@orivon/shim/wasi-p2/io.js'
import { componentImports } from '@orivon/shim/wasi-p2/imports.js'
import { GUEST_DATA_DIR } from './kind.js'
import type { Fetcher, NodeKind, Readiness } from './kind.js'
import { PinMismatch, loadComponent } from './component.js'
import type { LoadedComponent, LoaderSeams } from './component.js'
import { createConfinedFs } from './node-fs.js'
import { createNodeNet } from './node-net.js'
import { REAL } from './node-net.js'
import type { NodeNetDeps } from './node-net.js'
import { createNodeLookup } from './node-dns.js'
import { runOverStore } from './store-recovery.js'
import { certifiesName } from './name-certificate.js'
import { createRoutedNetDeps } from './node-route.js'
import { createProxiedNetDeps } from './node-proxy.js'
import type { WaySource } from './way-source.js'
import type { SignInSource } from './node-sign-in.js'
import { bindThroughNat64, throughNat64 } from './node-nat64.js'
import { bindUdp } from '../../broker/adapters/udp-adapter.js'
import type { RouteSource } from './node-route.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'
import { resolveLookup } from '../../broker/adapters/node-adapters.js'
import { failure } from './protocol.js'
import type { FromNode, LocalNodeConfig, NodeDnsReading } from './protocol.js'

export interface NodeServiceDeps {
  readonly post: (message: FromNode) => void
  readonly fetcher?: Fetcher
  readonly net?: NodeNetDeps
  /** Where the tunnel is, for a node started with `routed`: the process asks main (route-source.ts). Such a node with no route has no network. */
  readonly route?: RouteSource
  /** Which way the system sends each connection, for a node started with `proxied`: the process asks main (way-source.ts). Such a node with no way to ask has no network. */
  readonly ways?: WaySource
  /** The person's answers to a proxy that wants a sign-in: the process asks main (node-sign-in.ts). */
  readonly signIn?: SignInSource
  /** The fetch behind the node's DNS-over-HTTPS lookups, which only ever reaches `config.dohEndpoints`; the process's own `fetch` by default. */
  readonly dohFetch?: WebFetch
  /** The system's trusted roots that Node's list lacks, for a kind with an `extraRootsFile`. */
  readonly extraRoots?: () => Promise<readonly string[]>
  /** How far the node's wall clock is moved from this computer's, in ms, read each time the node asks the time. */
  readonly clockLead?: () => number
  /** Every log line the node writes, as it writes it. */
  readonly onLog?: (line: string) => void
  readonly pollEveryMs?: number
  /** Waits between runs of a node whose store could not be used; a test replaces it. */
  readonly wait?: (ms: number) => Promise<void>
  /** Test seams of the component loader. */
  readonly loader?: LoaderSeams
}

export interface RunningNode {
  /** Resolves with the component's exit code once it ends. */
  readonly finished: Promise<number>
  readonly compileMs: number
  stop: () => void
}

const LOG_TAIL = 40
const defaultFetcher: Fetcher = async (url, signal) => await fetch(url, { signal })

function lineSink (onLine: (line: string) => void): OutputStream {
  let pending = ''
  const decoder = new TextDecoder()
  return new OutputStream(async (bytes) => {
    pending += decoder.decode(bytes, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) onLine(line)
  })
}

/** No roots leaves no file, so one from an earlier run is not read again. */
async function writeExtraRoots (path: string, roots: readonly string[]): Promise<void> {
  if (roots.length === 0) await rm(path, { force: true })
  else await writeFile(path, `${roots.join('\n')}\n`)
}

export async function startNode (kind: NodeKind, config: LocalNodeConfig, deps: NodeServiceDeps): Promise<RunningNode> {
  const post = (message: FromNode): void => { deps.post(message.type === 'failed' ? failure(message.stage, message.message) : message) }
  try {
    await kind.prepare(config.dataDir, config.apiPort)
  } catch (error) {
    post({ type: 'failed', stage: 'start', message: `could not prepare the data directory: ${describe(error)}` })
    throw error
  }
  const roots = await deps.extraRoots?.() ?? []
  if (kind.extraRootsFile !== undefined) {
    try {
      await writeExtraRoots(join(config.dataDir, kind.extraRootsFile), roots)
    } catch (error) {
      deps.onLog?.(`the system's trusted roots could not be given to the node: ${describe(error)}`)
    }
  }
  const tail: string[] = []
  let readiness: Readiness | undefined
  const onLine = (line: string): void => {
    tail.push(line)
    if (tail.length > LOG_TAIL) tail.shift()
    readiness?.onLog?.(line)
    deps.onLog?.(line)
  }
  let portTaken = false
  /** The component with its own files, network and streams: one for each run. */
  const load = async (args: readonly string[]): Promise<LoadedComponent> => {
    let imports: ReturnType<typeof componentImports>
    try {
      imports = componentImports({
        fs: await createConfinedFs(config.dataDir),
        net: createNodeNet(config.apiPort, deps.net ?? netFor(config, deps, deps.onLog), { apiPortTaken: () => { portTaken = true }, ...(config.routed === true ? {} : { noPeerReached: () => { post({ type: 'no-peer-reached' }) } }) }),
        preopens: { [GUEST_DATA_DIR]: '/orivon/app' },
        args: [...args],
        env: {},
        stdin: new InputStream(async () => new Uint8Array(0)),
        stdout: lineSink(onLine),
        stderr: lineSink(onLine)
      })
      const clockLead = deps.clockLead
      if (clockLead !== undefined) imports['wasi:clocks/wall-clock'] = movedWallClock(imports['wasi:clocks/wall-clock'] as unknown as WallClock, clockLead)
    } catch (error) {
      post({ type: 'failed', stage: 'start', message: `could not set up the node's files and network: ${describe(error)}` })
      throw error
    }
    try {
      return await loadComponent(config.componentDir, config.componentName, config.files, imports, deps.loader)
    } catch (error) {
      post({ type: 'failed', stage: error instanceof PinMismatch ? 'artifact' : 'compile', message: describe(error) })
      throw error
    }
  }
  let args: readonly string[]
  try {
    args = kind.arguments(config)
    const unfit = await kind.store?.unfit?.(config.dataDir)
    if (kind.store !== undefined && unfit !== undefined) {
      console.warn(`[${kind.name}] ${unfit}; keeping its store in memory for this run`)
      args = kind.store.withoutStore(args)
    }
  } catch (error) {
    post({ type: 'failed', stage: 'start', message: `could not set up the node's files and network: ${describe(error)}` })
    throw error
  }
  let first: LoadedComponent | undefined = await load(args)

  const compileMs = first.compileMs
  deps.onLog?.(`compiled the component in ${String(Math.round(compileMs))} ms`)
  let stopped = false
  readiness = kind.watchReadiness({
    base: `http://127.0.0.1:${String(config.apiPort)}`,
    fetcher: deps.fetcher ?? defaultFetcher,
    post,
    everyMs: deps.pollEveryMs ?? 1_000
  })

  const store = kind.store
  const finished = runOverStore({
    args,
    store: store === undefined ? undefined : { ...store, remove: async () => { await store.remove(config.dataDir) } },
    run: async (withArgs) => {
      const loaded = first ?? await load(withArgs)
      first = undefined
      tail.length = 0
      return { code: await loaded.run(), lines: [...tail] }
    },
    prepare: async () => { await kind.prepare(config.dataDir, config.apiPort) },
    stopped: () => stopped,
    wait: deps.wait ?? (async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms) }) }),
    // Written to the browser's log, so a report says what happened to the node.
    log: (line) => { console.warn(`[${kind.name}] ${line}`) }
  }).then(
    ({ code, lines }) => {
      if (!stopped) post(runEnded(portTaken, config.apiPort, `the node stopped with exit code ${String(code)}${lines.length > 0 ? `: ${lines.slice(-3).join(' | ')}` : ''}`))
      return code
    },
    (error: unknown) => {
      if (!stopped) post(runEnded(portTaken, config.apiPort, `the node trapped: ${describe(error)}`))
      return 1
    }
  )

  return {
    finished,
    compileMs,
    stop: () => {
      stopped = true
      readiness?.stop()
    }
  }
}

type WasiTime = { readonly seconds: bigint, readonly nanoseconds: number }
type WallClock = Record<string, unknown> & { readonly now: () => WasiTime }

/** `clock` with its `now` moved by `leadMs()`: the node judges its records by it, and its own TLS the certificate dates. */
export function movedWallClock (clock: WallClock, leadMs: () => number): WallClock {
  return {
    ...clock,
    now: () => {
      const { seconds, nanoseconds } = clock.now()
      const moved = seconds * 1_000_000_000n + BigInt(nanoseconds) + BigInt(Math.round(leadMs())) * 1_000_000n
      return { seconds: moved / 1_000_000_000n, nanoseconds: Number(moved % 1_000_000_000n) }
    }
  }
}

/** The sockets and names a node reaches: this computer's, only the tunnel's when the config says `routed`, or whichever way the system sends each connection when it says `proxied`. A node with nobody to ask gets no network at all, never a direct one. */
function netFor (config: LocalNodeConfig, deps: NodeServiceDeps, trace: ((line: string) => void) | undefined): NodeNetDeps {
  if (config.routed === true) {
    if (deps.route === undefined) throw new Error('the node must run through a tunnel, and this process has no way to reach one')
    return createRoutedNetDeps(deps.route, config.dohEndpoints ?? [], undefined, trace)
  }
  const log = (line: string): void => { console.warn(`[local-node] ${line}`) }
  const report = (reading: NodeDnsReading): void => { deps.post({ type: 'dns', reading }) }
  if (config.proxied === true) {
    if (deps.ways === undefined) throw new Error('the system has a proxy, and this process has no way to ask which way it sends a connection')
    const proxied = createProxiedNetDeps(deps.ways.ask, config.dohEndpoints ?? [], { log, report, ...(deps.signIn === undefined ? {} : { signIn: deps.signIn }), onSignIn: (unsupported) => { deps.post({ type: 'proxy-sign-in', ...(unsupported ? { unsupported } : {}) }) }, ...(trace === undefined ? {} : { trace }) })
    deps.ways.onReset(proxied.reset)
    return proxied.deps
  }
  // The node's own socket, so a port taken on IPv4 is no reason to pass it over (the check is for an app's listener).
  const bind6: typeof bindUdp = async (ranges, signal, scope) => await bindUdp(ranges, signal, scope, 'ipv6', () => 'local')
  return { ...REAL, dial: throughNat64(REAL.dial), bind: bindThroughNat64(REAL.bind, bind6), lookup: createNodeLookup({ endpoints: config.dohEndpoints ?? [], fetch: deps.dohFetch ?? fetch, system: resolveLookup, certifies: certifiesName, log, report }) }
}

/** A node that ended after its own API port was refused to it died of that, whatever it printed. */
function runEnded (portTaken: boolean, port: number, message: string): FromNode {
  return portTaken ? { type: 'failed', stage: 'port', message: `its API port ${String(port)} is taken by another program` } : { type: 'failed', stage: 'run', message }
}

function describe (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

