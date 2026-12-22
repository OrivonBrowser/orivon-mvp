// The bundler's WebAssembly module, as the build worker carries it: gzipped and written as base64 inside the worker's own script, because a script that
// names no `fetch` has no way to read a file beside it. It is unpacked and hashed before it is compiled, and a module whose bytes are not the pinned ones is never run.
import type { LibraryRef } from '../../../../integrations/library-ref.js'
import { sha256Hex } from './verify.js'

/**
 * The copy of the bundler this build ships (`esbuild-wasm`). A new release changes the hash, and `tests/esbuild-module.test.ts` fails until this names
 * the new one, so an update of the bundler is a decision and never a silent one.
 */
export const ESBUILD_LIBRARY: LibraryRef = {
  id: 'lib.esbuild',
  version: '0.28.2',
  sha256: 'b1831a5c0f6cf688034fb94d0419812f165ea316a3380d3fc00a151e562d2eaf'
}

export type ModuleLoad =
  | { readonly ok: true, readonly module: WebAssembly.Module }
  | { readonly ok: false, readonly words: string }

const refuse = (why: string): ModuleLoad => ({ ok: false, words: `The bundler could not start: ${why}. Nothing was built.` })

function bytesOfBase64 (text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
  return bytes
}

async function gunzip (packed: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.length
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length }
  return bytes
}

/** The module `packed` (base64 of the gzipped bytes) holds, compiled, when its bytes hash to `expected`. */
export async function loadEsbuildModule (packed: string, expected: string = ESBUILD_LIBRARY.sha256): Promise<ModuleLoad> {
  let bytes: Uint8Array
  try {
    bytes = await gunzip(bytesOfBase64(packed))
  } catch {
    return refuse('its module could not be unpacked')
  }
  if (await sha256Hex(bytes) !== expected) return refuse('its module is not the one that was pinned')
  try {
    return { ok: true, module: await WebAssembly.compile(bytes as BufferSource) }
  } catch {
    return refuse('its module could not be compiled')
  }
}
