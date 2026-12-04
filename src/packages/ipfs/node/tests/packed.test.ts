import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { PackedMismatch, packedReader } from '../packed.js'
import type { PackedSource } from '../packed.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

function rig (files: Record<string, Uint8Array>): { source: PackedSource, fetched: string[] } {
  const fetched: string[] = []
  return { fetched, source: { fetchFile: async (name) => { fetched.push(name); const found = files[name]; if (found === undefined) throw new PackedMismatch(`${name} is not served`); return found }, sha256: async (bytes) => sha(bytes) } }
}

describe('the files a package carries', () => {
  const body = text('(module)')
  const pins = [{ name: 'node.core.wasm', bytes: body.length, sha256: sha(body) }]

  it('hands back the bytes that were hashed, for a file the build pins', async () => {
    const { source } = rig({ 'node.core.wasm': body })
    expect(await packedReader(pins, source)('node.core.wasm')).toBe(body)
  })

  it('refuses a file the build does not pin without fetching it, and a name that is not a plain file name', async () => {
    const { source, fetched } = rig({ 'other.wasm': body, '../node.core.wasm': body })
    const read = packedReader(pins, source)
    await expect(read('other.wasm')).rejects.toThrow(/does not pin/)
    await expect(read('../node.core.wasm')).rejects.toBeInstanceOf(PackedMismatch)
    expect(fetched).toEqual([])
  })

  it('refuses bytes of the wrong size or hash', async () => {
    await expect(packedReader(pins, rig({ 'node.core.wasm': text('(module )') }).source)('node.core.wasm')).rejects.toThrow(/is not the file this build pins/)
    const sameLength = text('(modulf)')
    expect(sameLength.length).toBe(body.length)
    await expect(packedReader(pins, rig({ 'node.core.wasm': sameLength }).source)('node.core.wasm')).rejects.toThrow(/is not the file this build pins/)
  })

  it('lets what the source says of a missing file reach the caller', async () => {
    await expect(packedReader(pins, rig({}).source)('node.core.wasm')).rejects.toThrow(/is not served/)
  })

  it('reads a file of the page through fetch and WebCrypto by default', async () => {
    const answers = vi.fn(async (url: string) => url === '/node.core.wasm' ? new Response(new Uint8Array(body)) : new Response('no', { status: 404 }))
    vi.stubGlobal('fetch', answers)
    try {
      expect([...await packedReader(pins)('node.core.wasm')]).toEqual([...body])
      expect(answers).toHaveBeenCalledWith('/node.core.wasm')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
