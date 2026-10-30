// Inside the Worker: links the libraries a component's glue imports. Each library is a reactor of its own, instantiated from its own jco
// output with only the pure part of what the caller holds (imports.ts `libraryImports`), and what it exports is handed to the component
// as the import of the same name. A library keeps its own memory and runs where it is called, so it cannot reach the caller's.

import { libraryGlueRefusal } from '../wasi-p2/glue-check.js'
import { libraryImports } from '../wasi-p2/imports.js'
import { libraryImportsOf, unmarkedAsyncImports } from '../wasi-p2/jco-output.js'
import { instantiateReactor, libraryMembers } from '../wasi-p2/run.js'
import type { IntegrationComponentDeps } from './integration-component.js'
import type { ComponentLibrary } from './integration-component-protocol.js'

/** Whether `text` is jco's instantiation-mode glue; a library that imports nothing has no trampoline to recognise it by. */
const isInstantiation = (text: string): boolean => /export\s*(?:async\s+)?function\s+instantiate\b|export\s*\{[^}]*\binstantiate\b/.test(text)

/**
 * The imports `glue` needs for the libraries it links, each as the functions of the library's exported interface; none when it links
 * none. A library the site did not declare, glue that is not jco's, glue that names more than a library may, and a library that does not
 * export what the component imports each end the start with the reason.
 */
export async function linkLibraries (
  glue: string,
  available: Readonly<Record<string, ComponentLibrary>>,
  deps: Pick<IntegrationComponentDeps, 'fetchText' | 'fetchBytes' | 'loadGlue' | 'wasm'>,
  caller: Readonly<Record<string, Record<string, unknown>>>
): Promise<Record<string, Record<string, unknown>>> {
  const linked: Record<string, Record<string, unknown>> = {}
  for (const wanted of libraryImportsOf(glue)) {
    const library = Object.hasOwn(available, wanted.declared) ? available[wanted.declared] : undefined
    if (library === undefined) throw new Error(`its code links ${wanted.declared}, which its site declares no library for`)
    const text = await deps.fetchText(library.glue)
    if (!isInstantiation(text)) throw new Error(`the glue of ${wanted.declared} is not the output of jco`)
    const refusal = libraryGlueRefusal(text)
    if (refusal !== null) throw new Error(`${wanted.declared}: ${refusal}`)
    const unmarked = unmarkedAsyncImports(text)
    if (unmarked.length > 0) throw new Error(`the glue of ${wanted.declared} lowers ${unmarked.join(', ')} synchronously, and this host answers them asynchronously`)
    const instantiate = await deps.loadGlue(library.glue, text)
    const getCoreModule = async (name: string): Promise<WebAssembly.Module> => await deps.wasm.compile(await deps.fetchBytes(new URL(name, library.base).href))
    const exports = await instantiateReactor(instantiate, getCoreModule, libraryImports(caller))
    const members = libraryMembers(exports, wanted.interface)
    linked[wanted.interface] = members
    linked[`${wanted.interface}@${wanted.declared.slice(wanted.declared.indexOf('@') + 1)}`] = members
  }
  return linked
}
