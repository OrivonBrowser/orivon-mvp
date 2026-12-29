// A system may answer a read with part of what was asked and nothing wrong (a network drive, a file system in user space). The
// whole of a file is then read on, and a part never passes for it.
import type * as FsPromises from 'node:fs/promises'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { nodeFs } from '../node-fs-adapter.js'

/** The most bytes one read answers with. */
const PART = 1000

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>()
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args)
      const read = handle.read.bind(handle) as (options: { buffer: Buffer, position: number, length: number }) => Promise<unknown>
      Object.defineProperty(handle, 'read', { value: async (options: { buffer: Buffer, position: number, length: number }) => await read({ ...options, length: Math.min(options.length, PART) }) })
      return handle
    }
  }
})

it('a file is read whole though the system answers each read with a part', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orivon-short-read-'))
  for (const size of [0, 1, PART, PART + 1, 5 * PART, 64 * 1024, 64 * 1024 + 1]) {
    const path = join(folder, String(size))
    const bytes = new Uint8Array(size).map((_, index) => index % 251)
    await writeFile(path, bytes)
    const back = await nodeFs(folder).readFile(path)
    expect(back.byteLength, `${String(size)} bytes`).toBe(size)
    expect(Buffer.compare(back, bytes), `${String(size)} bytes`).toBe(0)
  }
})
