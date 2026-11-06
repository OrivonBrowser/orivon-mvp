// How a shared copy gets onto disk: bytes written beside the target and renamed into place only when they are a WebAssembly module that hashes to the
// name they are kept under, so no file named `<sha256>.wasm` is ever anything else.
import { createHash } from 'node:crypto'
import { renameSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'

/** The bytes of a module and the length they were announced to have. */
export interface ByteSource {
  readonly byteLength: number
  readonly chunks: AsyncIterable<Uint8Array>
}

export type Written = { readonly ok: true } | { readonly ok: false, readonly reason: 'hash-mismatch' | 'not-wasm' | 'failed' }

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]

let writes = 0

/** Writes `source` to `target` through a temp file beside it, and renames it into place only when it hashes to `sha256`. */
export async function writeVerified (target: string, sha256: string, source: ByteSource): Promise<Written> {
  writes += 1
  const temp = `${target}.${String(process.pid)}.${String(writes)}.tmp`
  const hash = createHash('sha256')
  let total = 0
  // How many leading bytes have matched the WebAssembly magic: a source may deliver them in chunks shorter than it.
  let matched = 0
  let notWasm = false
  try {
    const handle = await open(temp, 'wx', 0o600)
    try {
      for await (const chunk of source.chunks) {
        for (let at = 0; matched < WASM_MAGIC.length && at < chunk.byteLength && !notWasm; at += 1, matched += 1) notWasm = chunk[at] !== WASM_MAGIC[matched]
        if (notWasm) break
        total += chunk.byteLength
        if (total > source.byteLength) break
        hash.update(chunk)
        await handle.write(chunk)
      }
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (notWasm || matched < WASM_MAGIC.length) {
      rmSync(temp, { force: true })
      return { ok: false, reason: 'not-wasm' }
    }
    if (total !== source.byteLength || hash.digest('hex') !== sha256) {
      rmSync(temp, { force: true })
      return { ok: false, reason: 'hash-mismatch' }
    }
    renameSync(temp, target)
    return { ok: true }
  } catch {
    rmSync(temp, { force: true })
    return { ok: false, reason: 'failed' }
  }
}
