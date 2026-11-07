// Inside the Worker: runs a component's jco output over the WASI 0.2 host, serves its `provider.call` one call at a time, and carries
// the component's `uses.call` to the host document. It has no sockets unless it was started `egress`, and then they are the
// browser's (socket-binding.ts). See README.md's Design notes for what the Worker holds.

import type { WasiFs } from '../wasi/context.js'
import { VIRTUAL_ROOT } from '../virtual-root.js'
import { isTermination } from '../wasi/termination.js'
import { glueRefusal } from '../wasi-p2/glue-check.js'
import { componentImports } from '../wasi-p2/imports.js'
import { InputStream, OutputStream } from '../wasi-p2/io.js'
import { BACKGROUND_EXPORT, PROGRESS_IMPORT, REACTOR_EXPORT, REACTOR_IMPORT, callExport, instantiateReactor, unmarkedAsyncImports } from '../wasi-p2/run.js'
import type { Instantiate } from '../wasi-p2/run.js'
import { PROGRESS_TEXT_LENGTH, isComponentFailure } from './integration-component-protocol.js'
import { linkLibraries } from './integration-libraries.js'
import type { ComponentCall, ComponentFailure, ComponentOutcome, ComponentStart, FromComponent, NetValue, ToComponent } from './integration-component-protocol.js'
import type { WitValue } from './integration-value.js'
import { createSocketBinding, valueOf } from './socket-binding.js'
import type { NetCall } from './socket-binding.js'

export interface IntegrationParent {
  post: (message: FromComponent) => void
  onMessage: (handler: (message: ToComponent) => void) => void
}

/** What the Worker needs from its surroundings; a test passes its own. */
export interface IntegrationComponentDeps {
  readonly wasm: typeof WebAssembly
  /** The component's files: the host session's storage. */
  readonly fs: WasiFs
  readonly fetchText: (url: string) => Promise<string>
  readonly fetchBytes: (url: string) => Promise<ArrayBuffer>
  /** Evaluates the glue at `url` and returns its `instantiate`. */
  readonly loadGlue: (url: string, text: string) => Promise<Instantiate>
}

/** Whether the component exports the background interface at all; the provider role reports it without calling it. */
const exportsBackground = (exports: Record<string, unknown>): boolean => {
  const members = Object.entries(exports).find(([key]) => key === BACKGROUND_EXPORT || key.startsWith(`${BACKGROUND_EXPORT}@`))?.[1]
  return typeof members === 'object' && members !== null && typeof (members as Record<string, unknown>).run === 'function'
}

const fail = (failure: ComponentFailure): ComponentOutcome => ({ ok: false, failure })

/** A kind a component returned or a trap it ended in, as the failure the host reads. */
export function failureOf (error: unknown): ComponentFailure {
  const payload = typeof error === 'object' && error !== null ? (error as { payload?: unknown }).payload : undefined
  return isComponentFailure(payload) ? payload : 'unavailable'
}

async function prepare (start: ComponentStart, deps: IntegrationComponentDeps, uses: (call: ComponentUsesCall) => Promise<ComponentOutcome>, net: NetCall, parent: IntegrationParent): Promise<Record<string, unknown>> {
  const text = await deps.fetchText(start.glue)
  const sockets = start.egress || start.offline === true
  const refusal = glueRefusal(text, { egress: sockets })
  if (refusal !== null) throw new Error(refusal)
  const unmarked = unmarkedAsyncImports(text, true)
  if (unmarked.length > 0) throw new Error(`its glue lowers ${unmarked.join(', ')} synchronously, and this host answers them asynchronously`)
  const instantiate = await deps.loadGlue(start.glue, text)
  const host = componentImports({
    fs: deps.fs,
    sockets: sockets ? createSocketBinding(net) : false,
    preopens: { '/': VIRTUAL_ROOT },
    args: [],
    env: {},
    stdin: new InputStream(async () => new Uint8Array(0)),
    stdout: new OutputStream(async () => {}),
    stderr: new OutputStream(async () => {})
  })
  const imports = {
    ...host,
    ...await linkLibraries(text, start.libraries ?? {}, deps, host),
    [REACTOR_IMPORT]: {
      call: async (code: string, fn: string, args: readonly WitValue[], serving: bigint | number | undefined): Promise<WitValue> => {
        const outcome = await uses({ code, function: fn, args, serving: serving === undefined ? undefined : Number(serving) })
        if (outcome.ok) return outcome.value
        throw Object.assign(new Error(outcome.failure), { payload: outcome.failure })
      }
    },
    [PROGRESS_IMPORT]: {
      // Answers at once and never fails the call: the document decides whether anyone listens, and a component is not told.
      report: (serving: bigint | number, detail: string, fraction: number | undefined): void => {
        try {
          if (typeof detail !== 'string') return
          const text = detail.length > PROGRESS_TEXT_LENGTH ? detail.slice(0, PROGRESS_TEXT_LENGTH) : detail
          parent.post({ type: 'component-progress', serving: Number(serving), detail: text, ...(typeof fraction === 'number' ? { fraction } : {}) })
        } catch {
          // A line is not worth a trap.
        }
      }
    }
  }
  const getCoreModule = async (name: string): Promise<WebAssembly.Module> => await deps.wasm.compile(await deps.fetchBytes(new URL(name, start.base).href))
  return await instantiateReactor(instantiate, getCoreModule, imports)
}

interface ComponentUsesCall {
  readonly code: string
  readonly function: string
  readonly args: readonly WitValue[]
  readonly serving: number | undefined
}

/**
 * Starts the component for `start` and serves what the host document sends. A call arriving while another runs is refused `limit`,
 * since the document queues calls and a second entry would corrupt memory left mid-call by a suspended one.
 */
export async function runIntegrationComponent (start: ComponentStart, parent: IntegrationParent, deps: IntegrationComponentDeps): Promise<void> {
  const waiting = new Map<number, (outcome: ComponentOutcome) => void>()
  let nextUse = 0
  const uses = async (call: ComponentUsesCall): Promise<ComponentOutcome> => await new Promise((resolve) => {
    nextUse += 1
    waiting.set(nextUse, resolve)
    parent.post({ type: 'component-uses', id: nextUse, ...call })
  })
  const netWaiting = new Map<number, { resolve: (value: NetValue) => void, reject: (error: unknown) => void }>()
  let nextNet = 0
  const net: NetCall = async (request) => await new Promise((resolve, reject) => {
    nextNet += 1
    netWaiting.set(nextNet, { resolve, reject })
    parent.post({ type: 'component-net', id: nextNet, request })
  })
  let running = false
  let exports: Record<string, unknown>
  parent.onMessage((message) => {
    if (message.type === 'component-uses-reply') {
      waiting.get(message.id)?.(message.outcome)
      waiting.delete(message.id)
    } else if (message.type === 'component-net-reply') {
      const asked = netWaiting.get(message.id)
      netWaiting.delete(message.id)
      try { asked?.resolve(valueOf(message.outcome)) } catch (error) { asked?.reject(error) }
    } else if (message.type === 'component-call') {
      void serve(message)
    }
  })
  const callProvider = (): ((...args: unknown[]) => Promise<unknown>) | undefined => callExport(exports, REACTOR_EXPORT, 'call')
  const serve = async (message: ComponentCall): Promise<void> => {
    const post = (outcome: ComponentOutcome): void => { parent.post({ type: 'component-result', id: message.id, outcome }) }
    const provider = callProvider()
    if (start.role !== 'provider' || provider === undefined) { post(fail('unavailable')); return }
    if (running) { post(fail('limit')); return }
    running = true
    try {
      const { id, depth, remainingMs } = message.context
      const value = await provider(message.code, message.function, message.args, { id: BigInt(id), depth, remainingMs: BigInt(Math.max(0, Math.floor(remainingMs))) })
      post({ ok: true, value: value as WitValue })
    } catch (error) {
      post(fail(failureOf(error)))
      // A withdrawn network ends the component rather than letting it retry; the document starts a fresh Worker for the next call.
      if (isTermination(error)) parent.post({ type: 'component-failed', reason: 'the browser ended the component' })
    } finally {
      running = false
    }
  }
  let run: (() => Promise<unknown>) | undefined
  let hasBackground = false
  try {
    exports = await prepare(start, deps, uses, net, parent)
    if (start.role === 'provider' && callProvider() === undefined) throw new Error(`the component does not export ${REACTOR_EXPORT}`)
    run = start.role === 'background' ? callExport(exports, BACKGROUND_EXPORT, 'run') : undefined
    hasBackground = run !== undefined || (start.role !== 'background' && exportsBackground(exports))
  } catch (error) {
    parent.post({ type: 'component-failed', reason: String((error as Error)?.message ?? error) })
    return
  }
  parent.post({ type: 'component-ready', background: hasBackground })
  if (run === undefined || start.role !== 'background') return
  try {
    await run()
    parent.post({ type: 'component-background-ended', failure: undefined })
  } catch (error) {
    parent.post({ type: 'component-background-ended', failure: failureOf(error) })
  }
}
