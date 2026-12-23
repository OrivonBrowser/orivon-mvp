// One run of the Swarm node in the package's page: its YAML written to the page's files, its WASI host over the page's sockets and files, the chain import answered by the package's
// own call of the chain's code, and the node's component loaded from checked bytes. The pieces are the ones the node always ran with (`../node-protocol/`,
// `../../../protocols/local-node/`); what differs is whose sockets and files they sit over. Nothing here is Electron's: it runs under plain vitest with a fake net and store.
import { InputStream, OutputStream } from '@orivon/shim/wasi-p2/io.js'
import { componentImports } from '@orivon/shim/wasi-p2/imports.js'
import { NODE_CHAIN_IMPORT } from '@orivon/shim/wasi-p2/jco-output.js'
import { scrubbedOf } from '../../../protocols/local-node/secret-scrub.js'
import { loadComponentFrom } from '../../../protocols/local-node/component-source.js'
import type { LoaderSeams, ReadChecked } from '../../../protocols/local-node/component-source.js'
import { GUEST_DATA_DIR } from '../../../protocols/local-node/kind.js'
import { movedWallClock } from '../../../protocols/local-node/wall-clock.js'
import type { WallClock } from '../../../protocols/local-node/wall-clock.js'
import type { Fetcher } from '../../../protocols/local-node/kind.js'
import type { FromNode, LocalNodeState, NodeSecret } from '../../../protocols/local-node/protocol.js'
import { createChainImport } from '../node/chain-import.js'
import { CONFIG_FILE, PROGRAM_NAME, nodeArguments, nodeYaml } from '../node/config.js'
import { PLAIN_KEY_FILES, SESSION_DIR } from '../node-protocol/key-files.js'
import { peerCountOfLog, watchReadiness } from '../node/readiness.js'
import { SWARM_API_PORT } from './declaration.js'
import { createNodeChain } from './chain-use.js'
import type { ChainCall, NodeChain } from './chain-use.js'
import type { RunningNode } from './lifecycle.js'
import type { PageFiles } from './page-fs.js'
import { swarmNodeNet } from './page-net.js'
import type { PageNet } from './page-net.js'

/** What the node keeps only for this run: its key in plain form, and the identity of a run whose key cannot be kept. They are never written to the page's storage. */
export const keptInStorage = (path: string): boolean => !(PLAIN_KEY_FILES as readonly string[]).includes(path) && path !== SESSION_DIR && !path.startsWith(`${SESSION_DIR}/`)

/** What a node that reached none of its peers says while it goes on trying; it fits what a page is told of a failed read. */
export const NO_PEER_REASON = 'None of its peers answered, as on a network that lets out only web traffic.'

export interface SwarmNodePageDeps {
  readonly net: PageNet
  readonly files: PageFiles
  /** The component's files, checked against the build's pins. */
  readonly read: ReadChecked
  /** One function of the chain's code, on the package's own grant. */
  readonly call: ChainCall
  /** The password that opens the node's keystore, and whether the key it opens is kept across runs. None: a password for this run alone and a key that dies with it. */
  readonly secret?: NodeSecret
  /** The node's wallet address, once its keystore is known: the broadcast gate checks who signed against it. */
  readonly wallet?: () => string | undefined
  /** Reads the node's own API for its peers, every `pollEveryMs`. None: the node is not watched, and its state is `starting` until it ends. */
  readonly fetcher?: Fetcher
  readonly onState?: (state: LocalNodeState) => void
  /** Every line the node writes, as it writes it. */
  readonly onLog?: (line: string) => void
  readonly pollEveryMs?: number
  readonly apiPort?: number
  /** How far the node's wall clock is moved from this computer's, in ms, read each time the node asks the time. */
  readonly clockLead?: () => number
  /** How the loader takes the glue as a module: a page's `script-src` takes no `data:` script, which is the loader's default, so the page names its way (`instantiateFromOrigin`). */
  readonly loader: LoaderSeams & { readonly instantiate: NonNullable<LoaderSeams['instantiate']> }
}

export interface RunningSwarmNode extends RunningNode {
  readonly compileMs: number
  readonly chain: NodeChain
}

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

const describe = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** Starts the node and resolves once its component is loaded and running; rejects, after saying why through `onState`, when it cannot be set up. */
export async function startSwarmNode (deps: SwarmNodePageDeps): Promise<RunningSwarmNode> {
  const port = deps.apiPort ?? SWARM_API_PORT
  // The password stands in the node's arguments, so a line it writes or a reason it fails with may hold it: nothing leaves this page without it taken out.
  const scrub = scrubbedOf(deps.secret?.value)
  const tell = (state: LocalNodeState): void => { deps.onState?.(state.state === 'failed' ? { ...state, reason: scrub(state.reason) } : state) }
  const post = (message: FromNode): void => {
    if (message.type === 'listening') tell({ state: 'starting' })
    else if (message.type === 'peers') tell({ state: 'starting', peers: message.count })
    else if (message.type === 'ready') tell({ state: 'ready', peers: message.peers })
    else if (message.type === 'failed') tell({ state: 'failed', reason: message.message })
  }
  tell({ state: 'starting' })
  const tail: string[] = []
  let logPeers: number | undefined
  const onLine = (raw: string): void => {
    const line = scrub(raw)
    tail.push(line)
    if (tail.length > 40) tail.shift()
    logPeers = peerCountOfLog(line) ?? logPeers
    deps.onLog?.(line)
  }

  const chain = createNodeChain(deps.call, deps.wallet)
  const sockets = swarmNodeNet(deps.net, undefined, (noneReached) => { tell({ state: 'starting', ...(noneReached ? { reason: NO_PEER_REASON } : {}) }) })
  let loaded
  try {
    const config = await deps.files.fs.open(CONFIG_FILE, 'w')
    await config.write({ position: 0, data: new TextEncoder().encode(nodeYaml(port, deps.secret?.kept === true)) })
    await config.close()
    const base: Record<string, unknown> = componentImports({
      fs: deps.files.fs,
      sockets: sockets.net,
      preopens: { [GUEST_DATA_DIR]: '/orivon/app' },
      args: nodeArguments(deps.secret === undefined ? {} : { secret: deps.secret }),
      env: {},
      stdin: new InputStream(async () => new Uint8Array(0)),
      stdout: lineSink(onLine),
      stderr: lineSink(onLine)
    })
    if (deps.clockLead !== undefined) base['wasi:clocks/wall-clock'] = movedWallClock(base['wasi:clocks/wall-clock'] as WallClock, deps.clockLead)
    const imports = {
      ...base,
      [NODE_CHAIN_IMPORT]: { request: createChainImport(chain.answer) }
    }
    loaded = await loadComponentFrom(deps.read, PROGRAM_NAME, imports, deps.loader)
  } catch (error) {
    chain.stop()
    await sockets.stop()
    tell({ state: 'failed', reason: `the node could not be set up: ${describe(error)}` })
    throw error
  }
  onLine(`compiled the component in ${String(Math.round(loaded.compileMs))} ms`)

  let stopped = false
  const watching = deps.fetcher === undefined
    ? undefined
    : watchReadiness({ base: `http://127.0.0.1:${String(port)}`, fetcher: deps.fetcher, post, logPeers: () => logPeers, everyMs: deps.pollEveryMs ?? 1_000 })
  const finished = loaded.run().then(
    (code) => {
      if (!stopped) tell({ state: 'failed', reason: `the node stopped with exit code ${String(code)}${tail.length > 0 ? `: ${tail.slice(-3).join(' | ')}` : ''}` })
      return code
    },
    (error: unknown) => {
      if (!stopped) tell({ state: 'failed', reason: `the node trapped: ${describe(error)}` })
      return 1
    }
  )
  return {
    finished,
    compileMs: loaded.compileMs,
    chain,
    stop: async () => {
      stopped = true
      watching?.()
      chain.stop()
      await sockets.stop()
      await deps.files.flush()
      tell({ state: 'off' })
    }
  }
}
