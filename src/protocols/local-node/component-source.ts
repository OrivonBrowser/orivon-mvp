// Loads jco's output for a node from a source of already-checked bytes: the glue is imported and each core module compiled from those same bytes, the
// glue with its debug log switched off (the one edit), so nothing can change between the check and the run. No file or hash of a platform is named
// here, so a node that runs in a page loads from its own bundle through the same steps a node in a utility process loads from a directory
// (component.ts). Entered through the WASI host (@orivon/shim/wasi-p2/run.ts).

import { isJcoOutput, instantiateComponent, nodeTranspileCommand, unmarkedNodeAsyncImports } from '@orivon/shim/wasi-p2/run.js'
import type { GetCoreModule, Instantiate } from '@orivon/shim/wasi-p2/run.js'

export interface LoadedComponent {
  /** Runs the component to its end and resolves with its exit code. */
  readonly run: () => Promise<number>
  /** How long the core modules took to compile, in ms. */
  readonly compileMs: number
}

/** The bytes of one file of the component, already checked against what the build pins: a name that is not pinned, or bytes that differ, throw. */
export type ReadChecked = (file: string) => Promise<Uint8Array>

/** jco's debug log as its glue defines it: every import call reads `process.env` through it, twice. */
const DEBUG_LOG = 'const _debugLog = (...args) => {\n    if (!globalThis?.process?.env?.JCO_DEBUG) { return; }\n    console.debug(...args);\n  };'

/** The pinned glue with its debug log made a no-op, unless JCO_DEBUG is set or the glue does not define the log exactly once. */
function withoutDebugLog (glue: string): string {
  if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.['JCO_DEBUG']) return glue
  const parts = glue.split(DEBUG_LOG)
  return parts.length === 2 ? parts.join('const _debugLog = () => {};') : glue
}

/** What a test replaces, and what a host that has no Node's `Buffer` supplies: how the glue is imported, and the WebAssembly to compile with. */
export interface LoaderSeams {
  /** Imports the glue text as a module; given the glue's file name for a test's sake. Absent, the glue is imported from a `data:` URL. */
  readonly instantiate?: (glue: string, file: string) => Promise<Instantiate>
  readonly wasm?: typeof WebAssembly
}

/**
 * The glue's import for a node that runs in a page, whose policy admits the scripts of its own origin and not a `data:` URL: the glue is imported from the page's own origin, where the browser serves the file
 * only from the bundle it verified (`file` is a name at the origin's root, as the page's checked reader fetches it), after the same bytes were read and checked by `loadComponentFrom`.
 */
export const instantiateFromOrigin: NonNullable<LoaderSeams['instantiate']> = async (_glue, file) =>
  (await import(/* @vite-ignore */ `/${file}`) as { instantiate: Instantiate }).instantiate

/** A module's text as a `data:` URL: a file in a directory with no `package.json` would make Node guess its module type and warn on stderr. */
function dataUrl (text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return `data:text/javascript;base64,${btoa(binary)}`
}

/** The pinned core module `file`, compiled from the bytes that were checked. */
export function coreModuleFrom (read: ReadChecked, compiled: { ms: number }, wasm: typeof WebAssembly = WebAssembly): GetCoreModule {
  return async (file) => {
    if (!file.endsWith('.wasm')) throw new Error(`the component asks for a core module named ${JSON.stringify(file)}`)
    const bytes = await read(file)
    const started = performance.now()
    const module = await wasm.compile(bytes as unknown as Uint8Array<ArrayBuffer>)
    compiled.ms += performance.now() - started
    return module
  }
}

export async function loadComponentFrom (read: ReadChecked, name: string, imports: Record<string, unknown>, seams: LoaderSeams = {}): Promise<LoadedComponent> {
  const glueFile = `${name}.js`
  const glue = new TextDecoder().decode(await read(glueFile))
  if (!isJcoOutput(glue)) throw new Error(`${glueFile} is not jco's output for a component`)
  const unmarked = unmarkedNodeAsyncImports(glue)
  if (unmarked.length > 0) throw new Error(`the component was not transpiled for this host (${unmarked.join(', ')}): ${nodeTranspileCommand(`${name}.wasm`)}`)
  const running = withoutDebugLog(glue)
  const instantiate = seams.instantiate === undefined
    ? (await import(/* @vite-ignore */ dataUrl(running)) as { instantiate: Instantiate }).instantiate
    : await seams.instantiate(running, glueFile)
  const compiled = { ms: 0 }
  const run = await instantiateComponent(instantiate, coreModuleFrom(read, compiled, seams.wasm), imports)
  return { run, compileMs: compiled.ms }
}
