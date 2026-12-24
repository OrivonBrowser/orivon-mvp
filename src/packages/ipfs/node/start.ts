// Starts the IPFS node's component in the page: the arguments, the files and the network the component is handed, and the load. On the page's own files and the broker's sockets, with nothing
// reached by a path of this computer, and every reason for failing said at once. The component runs on the page's own thread: its waits on a socket or a file suspend through JSPI.

import { componentImports } from '@orivon/shim/wasi-p2/imports.js'
import type { SocketNet } from '@orivon/shim/wasi-p2/addresses.js'
import { InputStream, OutputStream } from '@orivon/shim/wasi-p2/io.js'
import type { WasiFs } from '@orivon/shim/wasi/context.js'
import { scrubbedOf } from '../../../protocols/local-node/secret-scrub.js'
import { keptComponent, prepareComponent } from '../../../protocols/local-node/component-source.js'
import type { LoadedComponent, LoaderSeams, PreparedComponent, ReadChecked } from '../../../protocols/local-node/component-source.js'
import { GUEST_DATA_DIR } from '../../../protocols/local-node/kind.js'
import { movedWallClock } from '../../../protocols/local-node/wall-clock.js'
import type { WallClock } from '../../../protocols/local-node/wall-clock.js'
import { failure } from '../../../protocols/local-node/protocol.js'
import type { FromNode, LocalNodeConfig } from '../../../protocols/local-node/protocol.js'
import { KEYS_LOCK_DIRECTORY, LOCK_DIRECTORY, PROGRAM_NAME, nodeArguments, storelessArguments } from './config.js'
import { PackedMismatch } from './packed.js'
import { writeExtraRoots } from './extra-roots.js'
import { dropSetAside, runOverStore, setStoreAside } from './store-recovery.js'
import type { StoreUse } from './store-recovery.js'

export interface PageNodeDeps {
  readonly fs: WasiFs
  /** The network the component reaches, already held to its limits. */
  readonly net: SocketNet
  readonly read: ReadChecked
  readonly post: (message: FromNode) => void
  readonly onLog?: (line: string) => void
  readonly loader?: LoaderSeams
  /** The component prepared once for the life of the page, so a start after an idle stop compiles nothing; absent, it is prepared from `read` for this start. */
  readonly component?: () => Promise<PreparedComponent>
  /** How far the node's wall clock is moved from this computer's, in ms, read each time the node asks the time. */
  readonly clockLead?: () => number
  /** The computer's trusted roots that the node's own list lacks, as PEM; written to the file it reads. Empty or absent for none. */
  readonly extraRoots?: string
  /** Closes every file a run that ended left open: a file held open can be neither moved nor opened again. */
  readonly closeOpen?: () => Promise<void>
  /** What each run is over: the store there was, one made in place of a damaged one, or none (`store-recovery.ts`). Told as the run begins. */
  readonly onStore?: (use: StoreUse) => void
  /** Written to the browser's log: what became of a store that could not be used. */
  readonly warn?: (line: string) => void
  /** The wait between runs of a node whose store could not be used; a test replaces it. */
  readonly wait?: (ms: number) => Promise<void>
}

export interface RunningPageNode {
  /** Resolves with the component's exit code once it ends. */
  readonly finished: Promise<number>
  readonly compileMs: number
  /** Marks the end as asked for, so it is not reported as a failure. */
  readonly stop: () => void
}

const LOG_TAIL = 40
/** Where the component sees its files: the one directory the page holds for it. */
const APP_ROOT = '/orivon/app'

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

/** Takes away the locks a node killed in the middle of a write left beside its databases; one process at a time uses the directory, so a lock found here is stale. */
async function takeAwayLocks (fs: WasiFs): Promise<void> {
  for (const lock of [LOCK_DIRECTORY, KEYS_LOCK_DIRECTORY]) {
    await fs.rm(lock, { recursive: true }).catch((error: unknown) => {
      if ((error as { code?: unknown } | null)?.code !== 'notFound') throw error
    })
  }
}

/** The component's own name, which is its glue's: `ipfs-node.js`. */
export const COMPONENT_NAME = PROGRAM_NAME

/** Starts the node and resolves once the component runs; every failure of the setup is posted as `failed` and thrown. */
export async function startPageNode (config: Pick<LocalNodeConfig, 'apiPort' | 'options' | 'secret'>, deps: PageNodeDeps): Promise<RunningPageNode> {
  // The secret stands in the node's arguments, so a line it writes or a reason it fails with may hold it: nothing leaves this page without it taken out.
  const scrub = scrubbedOf(config.secret?.value)
  const post = (message: FromNode): void => { deps.post(message.type === 'failed' ? failure(message.stage, scrub(message.message)) : message) }
  try {
    await takeAwayLocks(deps.fs)
  } catch (error) {
    post({ type: 'failed', stage: 'start', message: `could not prepare the node's files: ${describe(error)}` })
    throw error
  }
  try {
    await writeExtraRoots(deps.fs, deps.extraRoots ?? '')
  } catch (error) {
    deps.onLog?.(`the system's trusted roots could not be given to the node: ${describe(error)}`)
  }
  const tail: string[] = []
  const onLine = (raw: string): void => {
    const line = scrub(raw)
    tail.push(line)
    if (tail.length > LOG_TAIL) tail.shift()
    deps.onLog?.(line)
  }
  const component = deps.component ?? keptComponent(async () => await prepareComponent(deps.read, COMPONENT_NAME, deps.loader))
  /** The component with its own files, network and streams: one for each run. */
  const load = async (use: StoreUse): Promise<LoadedComponent> => {
    let imports: Record<string, unknown>
    try {
      imports = componentImports({
        fs: deps.fs,
        sockets: deps.net,
        preopens: { [GUEST_DATA_DIR]: APP_ROOT },
        args: use === 'none' ? storelessArguments(config) : nodeArguments(config),
        env: {},
        stdin: new InputStream(async () => new Uint8Array(0)),
        stdout: lineSink(onLine),
        stderr: lineSink(onLine)
      })
      if (deps.clockLead !== undefined) imports['wasi:clocks/wall-clock'] = movedWallClock(imports['wasi:clocks/wall-clock'] as WallClock, deps.clockLead)
    } catch (error) {
      post({ type: 'failed', stage: 'start', message: `could not set up the node's files and network: ${describe(error)}` })
      throw error
    }
    try {
      return await (await component()).load(imports)
    } catch (error) {
      post({ type: 'failed', stage: error instanceof PackedMismatch ? 'artifact' : 'compile', message: describe(error) })
      throw error
    }
  }
  let first: Awaited<ReturnType<typeof load>> | undefined = await load('kept')
  const { compileMs } = first
  deps.onLog?.(`compiled the component in ${String(Math.round(compileMs))} ms`)
  let stopped = false
  const finished = runOverStore({
    run: async (use) => {
      const loaded = first ?? await load(use)
      first = undefined
      tail.length = 0
      deps.onStore?.(use)
      return { code: await loaded.run(), lines: [...tail] }
    },
    setAside: async () => {
      await deps.closeOpen?.()
      await setStoreAside(deps.fs)
    },
    dropSetAside: async () => await dropSetAside(deps.fs),
    prepare: async () => {
      await deps.closeOpen?.()
      await takeAwayLocks(deps.fs)
    },
    stopped: () => stopped,
    wait: deps.wait ?? (async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms) }) }),
    log: (line) => { deps.warn?.(scrub(line)) }
  }).then(
    ({ code, lines }) => {
      if (!stopped) post(failure('run', `the node stopped with exit code ${String(code)}${lines.length > 0 ? `: ${lines.slice(-3).join(' | ')}` : ''}`))
      return code
    },
    (error: unknown) => {
      if (!stopped) post(failure('run', `the node trapped: ${describe(error)}`))
      return 1
    }
  )
  return { finished, compileMs, stop: () => { stopped = true } }
}
