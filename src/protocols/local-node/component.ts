// Loads jco's output for the node from a directory, running only bytes that
// match the pins main handed over: each file is read once and hashed, and the
// glue is imported and each core module compiled from those same bytes
// (component-source.ts), so nothing can change between the check and the run.
// Entered through the WASI host (@orivon/shim/wasi-p2/run.ts).

import type { GetCoreModule } from '@orivon/shim/wasi-p2/run.js'
import { coreModuleFrom, loadComponentFrom } from './component-source.js'
import type { LoadedComponent, LoaderSeams } from './component-source.js'
import { PinMismatch, readPinned } from './pinned-file.js'
import type { PinnedFile } from './protocol.js'

export { PinMismatch, readPinned }
export type { LoadedComponent, LoaderSeams }

/** The pinned core module `file`, compiled from the bytes that were checked. */
export function coreModuleReader (directory: string, pins: readonly PinnedFile[], compiled: { ms: number }, wasm: typeof WebAssembly = WebAssembly): GetCoreModule {
  return coreModuleFrom(async (file) => await readPinned(directory, pins, file), compiled, wasm)
}

export async function loadComponent (directory: string, name: string, pins: readonly PinnedFile[], imports: Record<string, unknown>, seams: LoaderSeams = {}): Promise<LoadedComponent> {
  return await loadComponentFrom(async (file) => await readPinned(directory, pins, file), name, imports, seams)
}
