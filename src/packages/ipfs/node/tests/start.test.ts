import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { instantiateFrom, tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import { hasJspi, jspiWebAssembly } from '@orivon/shim/wasi/tests/support/jspi.js'
import type { SocketNet } from '@orivon/shim/wasi-p2/addresses.js'
import type { FromNode, PinnedFile } from '../../../../protocols/local-node/protocol.js'
import { KEYS_LOCK_DIRECTORY, LOCK_DIRECTORY } from '../config.js'
import { packedReader } from '../packed.js'
import type { PackedSource } from '../packed.js'
import { startPageNode } from '../start.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const NO_NET: SocketNet = { connect: async () => { throw new Error('offline') }, listen: async () => { throw new Error('offline') }, udpBind: async () => { throw new Error('offline') }, lookup: async () => [] }
const seams = { instantiate: async (glue: string) => instantiateFrom(glue, jspiWebAssembly), wasm: jspiWebAssembly }

/** The component fixture as a package would carry it: the glue under the node's own name, and the core modules. */
function carried (): { pins: PinnedFile[], source: PackedSource, files: Map<string, Uint8Array> } {
  const fixture = tourFixture()
  const files = new Map<string, Uint8Array>([['ipfs-node.js', new TextEncoder().encode(fixture.glue)], ...fixture.cores])
  return { files, pins: [...files].map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: sha(bytes) })), source: { fetchFile: async (name) => files.get(name) ?? new Uint8Array(0), sha256: async (bytes) => sha(bytes) } }
}

function rig (): { posted: FromNode[], post: (message: FromNode) => void, backend: ReturnType<typeof memoryBackend> } {
  const posted: FromNode[] = []
  return { posted, post: (message) => { posted.push(message) }, backend: memoryBackend() }
}

describe('starting the node in the page', () => {
  it('takes away the locks a killed node left, in the node\'s directory, before the component is looked for', async () => {
    const { post, backend } = rig()
    backend.directories.add(LOCK_DIRECTORY)
    backend.directories.add(KEYS_LOCK_DIRECTORY)
    const { pins, source } = carried()
    await expect(startPageNode({ apiPort: 24_451 }, { fs: createPageFs(backend), net: NO_NET, read: packedReader([], source), post })).rejects.toThrow()
    expect(backend.directories.has(LOCK_DIRECTORY)).toBe(false)
    expect(backend.directories.has(KEYS_LOCK_DIRECTORY)).toBe(false)
    expect(pins.length).toBeGreaterThan(0)
  })

  it('posts why when a file is not the pinned one, so a node that cannot start is not waited for', async () => {
    const { post, backend, posted } = rig()
    const { pins, source, files } = carried()
    files.set('ipfs-node.js', new TextEncoder().encode(`${tourFixture().glue}\n// changed after it was pinned`))
    await expect(startPageNode({ apiPort: 24_451 }, { fs: createPageFs(backend), net: NO_NET, read: packedReader(pins, source), post, loader: seams })).rejects.toThrow()
    expect(posted).toEqual([{ type: 'failed', stage: 'artifact', message: expect.stringContaining('is not the file this build pins') as string }])
  })

  it('takes the secret out of a reason it posts, so a failure that names it puts none in the report', async () => {
    const { post, backend, posted } = rig()
    const secret = 'cd'.repeat(24)
    await expect(startPageNode({ apiPort: 24_451, secret: { value: secret, kept: true } }, { fs: createPageFs(backend), net: NO_NET, read: async () => { throw new Error(`could not read the program (started with ${secret})`) }, post, loader: seams })).rejects.toThrow()
    expect(posted).toEqual([{ type: 'failed', stage: 'compile', message: 'could not read the program (started with [secret])' }])
  })

  it('posts a compile failure for glue that is not a component\'s output', async () => {
    const { post, backend, posted } = rig()
    const bytes = new TextEncoder().encode('console.log(1)')
    await expect(startPageNode({ apiPort: 24_451 }, { fs: createPageFs(backend), net: NO_NET, read: packedReader([{ name: 'ipfs-node.js', bytes: bytes.length, sha256: sha(bytes) }], { fetchFile: async () => bytes, sha256: async (value) => sha(value) }), post, loader: seams })).rejects.toThrow(/not jco's output/)
    expect(posted).toEqual([{ type: 'failed', stage: 'compile', message: expect.stringContaining("is not jco's output") as string }])
  })

  it.skipIf(!hasJspi)('runs the component on the page\'s files and network with the node\'s own arguments, and reports an end it did not ask for', async () => {
    const { post, backend, posted } = rig()
    const { pins, source } = carried()
    const lines: string[] = []
    const node = await startPageNode({ apiPort: 24_451 }, { fs: createPageFs(backend), net: NO_NET, read: packedReader(pins, source), post, loader: seams, onLog: (line) => { lines.push(line) } })
    expect(await node.finished).toBe(1)
    expect(lines).toContain('done')
    expect(posted).toEqual([{ type: 'failed', stage: 'run', message: 'the node stopped with exit code 1: done' }])
  })

  it.skipIf(!hasJspi)('reports nothing of an end it asked for', async () => {
    const { post, backend, posted } = rig()
    const { pins, source } = carried()
    const node = await startPageNode({ apiPort: 24_451 }, { fs: createPageFs(backend), net: NO_NET, read: packedReader(pins, source), post, loader: seams })
    node.stop()
    await node.finished
    expect(posted).toEqual([])
  })
})
