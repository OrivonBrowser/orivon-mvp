// Runs a WASI 0.2 component from jco's transpiled output: checks the output
// marks every import the host answers asynchronously, instantiates it against
// the host, and enters it through wasi:cli/run (a command) or through a named
// export (a reactor, which stays instantiated and is called more than once).

import { ComponentExit } from './basics.js'
import { ASYNC_EXPORTS, ASYNC_IMPORTS } from './imports.js'

export type GetCoreModule = (name: string) => Promise<WebAssembly.Module>
export type Instantiate = (getCoreModule: GetCoreModule, imports: Record<string, unknown>) => Promise<Record<string, unknown>>

/**
 * jco's glue names each import it lowers `<interface>@<version>#<camelCaseName>`
 * and marks an asynchronous one right after; the pattern survives a minifier.
 */
const TRAMPOLINE = /([\w$]+)\.fnName\s*=\s*(['"])([^'"@]+)@[^'"#]*#([^'"]+)\2\s*[;,]?\s*(\1\.manuallyAsync\s*=\s*(?:true|!0))?/g

function camelCase (name: string): string {
  return name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())
}

/** `wasi:io/poll#[method]pollable.block` as the glue names it: `wasi:io/poll#block`. */
function glueName (selector: string): string {
  const [iface = '', fn = ''] = selector.split('#')
  return `${iface}#${camelCase(fn.slice(fn.lastIndexOf('.') + 1))}`
}

const ASYNC_GLUE_NAMES = new Set(ASYNC_IMPORTS.map(glueName))

/** What a logic component imports of the browser and exports for it to call (resources/wit/orivon-integration.wit). */
export const REACTOR_IMPORT = 'orivon:integration/uses'
export const REACTOR_EXPORT = 'orivon:integration/provider'
const REACTOR_ASYNC_IMPORTS: readonly string[] = [`${REACTOR_IMPORT}#call`]
const REACTOR_ASYNC_EXPORTS: readonly string[] = [`${REACTOR_EXPORT}#call`]
const REACTOR_GLUE_NAMES = new Set([...ASYNC_GLUE_NAMES, ...REACTOR_ASYNC_IMPORTS.map(glueName)])

/** Whether `text` is jco's instantiation-mode output at all: a fallback page served for a missing file is not. */
export function isJcoOutput (text: string): boolean {
  return /export\s*(?:async\s+)?function\s+instantiate\b|export\s*\{[^}]*\binstantiate\b/.test(text) && new RegExp(TRAMPOLINE.source).test(text)
}

/**
 * The imports the host answers asynchronously that `glue` lowers synchronously: each would receive a promise. A reactor's glue
 * is also checked for the one import its world has beyond the command's.
 */
export function unmarkedAsyncImports (glue: string, reactor = false): string[] {
  const names = reactor ? REACTOR_GLUE_NAMES : ASYNC_GLUE_NAMES
  const unmarked: string[] = []
  for (const [, , , iface, fn, marked] of glue.matchAll(TRAMPOLINE)) {
    const name = `${iface}#${fn}`
    if (names.has(name) && marked === undefined) unmarked.push(name)
  }
  return unmarked
}

/** The command a port transpiles a component with, for the message that refuses output made otherwise. */
export function transpileCommand (component: string): string {
  const name = component.replace(/^.*\//, '').replace(/\.wasm$/, '')
  return `jco transpile ${component} --name ${name} -o ${name}.p2 --instantiation async --async-mode jspi --no-nodejs-compat ` +
    `--async-exports wasi:cli/run#run ${ASYNC_IMPORTS.map((selector) => `--async-imports '${selector}'`).join(' ')}`
}

/** The command `transpileCommand` names, for a logic component: its one import and its one export are asynchronous as well. */
export function reactorTranspileCommand (component: string): string {
  const name = component.replace(/^.*\//, '').replace(/\.wasm$/, '')
  return `jco transpile ${component} --name ${name} -o ${name}.p2 --instantiation async --async-mode jspi --no-nodejs-compat ` +
    [...REACTOR_ASYNC_EXPORTS.map((selector) => `--async-exports '${selector}'`), ...[...ASYNC_IMPORTS, ...REACTOR_ASYNC_IMPORTS].map((selector) => `--async-imports '${selector}'`)].join(' ')
}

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
