// A worker pack held in memory, and the scripts a fake runtime (Node itself) runs from it.
import { createHash } from 'node:crypto'
import type { PackRead, PackSource } from '../pack.js'

export const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Echoes everything that reaches file descriptor 3 back to it, prints its own arguments, and exits when its end of fd 3 closes. */
export const ECHO_WORKER = `
const net = require('net')
const ipc = new net.Socket({ fd: 3, readable: true, writable: true })
ipc.on('data', (chunk) => ipc.write(chunk))
ipc.on('end', () => process.exit(0))
process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env).sort() }) + '\\n')
`

/** Never reads its IPC end and never exits on its own, and starts a child that does the same: only a kill ends it. */
export const STUBBORN_WORKER = `
const { spawn } = require('child_process')
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
process.stdout.write('grandchild ' + child.pid + '\\n')
setInterval(() => {}, 1000)
`

export interface MemoryPack {
  readonly source: PackSource
  /** Every path read, `pack.json` included, in order. */
  readonly reads: string[]
  readonly files: Map<string, Uint8Array>
}

/** `files` by pack-relative path; `pack.json` is made from them unless `packJson` is given. */
export function memoryPack (files: Record<string, string>, packJson?: unknown): MemoryPack {
  const held = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(files)) held.set(path, new TextEncoder().encode(text))
  const listing = packJson ?? { format: 'orivon-bare-pack/1', files: [...held].map(([path, bytes]) => ({ path, bytes: bytes.byteLength, sha256: sha256(bytes) })) }
  held.set('pack.json', new TextEncoder().encode(JSON.stringify(listing)))
  const reads: string[] = []
  const source: PackSource = {
    read: async (path, maxBytes): Promise<PackRead> => {
      reads.push(path)
      const bytes = held.get(path)
      if (bytes === undefined) return { ok: false, reason: 'there is no such file' }
      return bytes.byteLength > maxBytes ? { ok: false, reason: 'too long' } : { ok: true, bytes }
    }
  }
  return { source, reads, files: held }
}
