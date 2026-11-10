// Runs a WASI 0.2 component from jco's transpiled output: checks the output
// marks every import the host answers asynchronously, instantiates it against
// the host, and enters it through wasi:cli/run (a command) or through a named
// export (a reactor, which stays instantiated and is called more than once).

import { ComponentExit } from './basics.js'
import { ASYNC_EXPORTS, BACKGROUND_EXPORT, NODE_CHAIN_IMPORT, PROGRESS_IMPORT, REACTOR_EXPORT, REACTOR_IMPORT, isJcoOutput, libraryImportsOf, nodeTranspileCommand, reactorTranspileCommand, transpileCommand, unmarkedAsyncImports, unmarkedNodeAsyncImports } from './jco-output.js'

export { BACKGROUND_EXPORT, NODE_CHAIN_IMPORT, PROGRESS_IMPORT, REACTOR_EXPORT, REACTOR_IMPORT, isJcoOutput, libraryImportsOf, nodeTranspileCommand, reactorTranspileCommand, transpileCommand, unmarkedAsyncImports, unmarkedNodeAsyncImports }

export type GetCoreModule = (name: string) => Promise<WebAssembly.Module>
export type Instantiate = (getCoreModule: GetCoreModule, imports: Record<string, unknown>) => Promise<Record<string, unknown>>

/** jco makes an export it was told is asynchronous an async function; any other would trap at its first suspending import. */
function runExport (exports: Record<string, unknown>): () => Promise<unknown> {
  const entry = Object.entries(exports).find(([key]) => key === 'run' || key.startsWith('wasi:cli/run@'))?.[1] as { run?: unknown } | undefined
  if (typeof entry?.run !== 'function') throw new TypeError('the component does not export wasi:cli/run: only a command component can be spawned')
  if (entry.run.constructor.name !== 'AsyncFunction') throw new TypeError(`its wasi:cli/run export was not transpiled as asynchronous: transpile it with --async-exports ${ASYNC_EXPORTS.join(' ')}`)
  return entry.run as () => Promise<unknown>
}

/**
 * Instantiates the component; the function it resolves with runs it, and
 * resolves with the exit code: 0 when run returns, 1 when it returns an
 * error, the code wasi:cli/exit was given otherwise.
 */
export async function instantiateComponent (instantiate: Instantiate, getCoreModule: GetCoreModule, imports: Record<string, unknown>): Promise<() => Promise<number>> {
  const run = runExport(await instantiate(getCoreModule, imports))
  return async () => {
    try {
      await run()
      return 0
    } catch (error) {
      if (error instanceof ComponentExit) return error.code
      if (typeof error === 'object' && error !== null && 'payload' in error) return 1
      throw error
    }
  }
}

export async function runComponent (instantiate: Instantiate, getCoreModule: GetCoreModule, imports: Record<string, unknown>): Promise<number> {
  return await (await instantiateComponent(instantiate, getCoreModule, imports))()
}

/** The members of one exported interface, found under its versioned or its bare name. */
function exportedInterface (exports: Record<string, unknown>, iface: string): Record<string, unknown> | undefined {
  const found = Object.entries(exports).find(([key]) => key === iface || key.startsWith(`${iface}@`))?.[1]
  return typeof found === 'object' && found !== null ? found as Record<string, unknown> : undefined
}

/**
 * Instantiates a reactor: a component that stays instantiated and is entered through the functions of its exports, as many times as
 * it is asked. The exports are returned whole; `callExport` finds one function in them.
 */
export async function instantiateReactor (instantiate: Instantiate, getCoreModule: GetCoreModule, imports: Record<string, unknown>): Promise<Record<string, unknown>> {
  return await instantiate(getCoreModule, imports)
}

/**
 * The functions of the interface a library exports, bound to it, for a component to import under the same name. A library answers
 * where it is called and suspends nowhere (it holds nothing to wait on), so a function that would answer later is refused by name.
 */
export function libraryMembers (exports: Record<string, unknown>, iface: string): Record<string, unknown> {
  const members = exportedInterface(exports, iface)
  if (members === undefined) throw new TypeError(`the library does not export ${iface}`)
  const bound: Record<string, unknown> = {}
  for (const [name, member] of Object.entries(members)) {
    if (typeof member !== 'function') continue
    if (member.constructor.name === 'AsyncFunction') throw new TypeError(`its ${iface}#${name} export is asynchronous: a library answers where it is called, so transpile it with no asynchronous export`)
    bound[name] = member.bind(members)
  }
  return bound
}

/**
 * One function of an exported interface, bound to it; undefined when the component does not export the interface (an optional export).
 * A function jco was not told is asynchronous would trap at its first suspending import, so it is refused by name.
 */
export function callExport (exports: Record<string, unknown>, iface: string, name: string): ((...args: unknown[]) => Promise<unknown>) | undefined {
  const members = exportedInterface(exports, iface)
  if (members === undefined) return undefined
  const fn = members[name]
  if (typeof fn !== 'function') throw new TypeError(`the component's ${iface} has no function ${name}`)
  if (fn.constructor.name !== 'AsyncFunction') throw new TypeError(`its ${iface}#${name} export was not transpiled as asynchronous: transpile it with --async-exports '${iface}#${name}'`)
  return fn.bind(members) as (...args: unknown[]) => Promise<unknown>
}
