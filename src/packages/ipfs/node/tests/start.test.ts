import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { instantiateFrom, tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import { hasJspi, jspiWebAssembly } from '@orivon/shim/wasi/tests/support/jspi.js'
import type { SocketNet } from '@orivon/shim/wasi-p2/addresses.js'
import type { FromNode, PinnedFile } from '../../../../protocols/local-node/protocol.js'
import type { Instantiate } from '@orivon/shim/wasi-p2/run.js'
import { DATABASE_FILE, KEYS_LOCK_DIRECTORY, LOCK_DIRECTORY } from '../config.js'
import { featureOptions } from '../protocol.js'
import { SET_ASIDE_FILE } from '../store-recovery.js'
import type { StoreUse } from '../store-recovery.js'
import { packedReader } from '../packed.js'
import type { PackedSource } from '../packed.js'
import { COMPONENT_NAME, startPageNode } from '../start.js'
import { keptComponent, prepareComponent } from '../../../../protocols/local-node/component-source.js'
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

describe('a start after the node was stopped', () => {
  it.skipIf(!hasJspi)('reads and compiles nothing again when the page keeps the prepared component', async () => {
    const { post, backend } = rig()
    const { pins, source } = carried()
    const read = vi.fn(packedReader(pins, source))
    const compile = vi.spyOn(jspiWebAssembly, 'compile')
    const component = keptComponent(async () => await prepareComponent(read, COMPONENT_NAME, seams, pins.map((pin) => pin.name).filter((name) => name.endsWith('.wasm'))))
    const deps = { fs: createPageFs(backend), net: NO_NET, read, post, component }
    await (await startPageNode({ apiPort: 24_451 }, deps)).finished
    const [reads, compiles] = [read.mock.calls.length, compile.mock.calls.length]
    expect(compiles).toBeGreaterThan(0)
    await (await startPageNode({ apiPort: 24_451 }, deps)).finished
    expect(read.mock.calls.length).toBe(reads)
    expect(compile.mock.calls.length).toBe(compiles)
    compile.mockRestore()
  })
})

describe('a node whose store cannot be opened', () => {
  const MALFORMED = 'Error: sqlite: database disk image is malformed\n'
  const LOCKED = 'Error: sqlite: database is locked\n'
  /** The end of a run that found nothing wrong, which nobody asked for here. */
  const ENDED = { type: 'failed', stage: 'run', message: 'the node stopped with exit code 0' }

  /** A component that ends each run with the next of `says` on its error stream and exit code 1, or ends with 0 once there is none; what each run was given. */
  function failing (says: string[]): { loader: { instantiate: () => Promise<Instantiate> }, args: string[][] } {
    const args: string[][] = []
    const instantiate: Instantiate = async (_core, imports) => {
      const wasi = imports as unknown as { 'wasi:cli/environment': { getArguments: () => string[] }, 'wasi:cli/stderr': { getStderr: () => { blockingWriteAndFlush: (bytes: Uint8Array) => Promise<void> } } }
      return {
        'wasi:cli/run@0.2.0': {
          run: async function run () {
            args.push(wasi['wasi:cli/environment'].getArguments())
            const said = says.shift()
            if (said === undefined) return
            await wasi['wasi:cli/stderr'].getStderr().blockingWriteAndFlush(new TextEncoder().encode(said))
            throw Object.assign(new Error('the component ended'), { payload: undefined })
          }
        }
      }
    }
    return { loader: { instantiate: async () => instantiate }, args }
  }

  async function run (says: string[]): Promise<{ posted: FromNode[], uses: StoreUse[], warned: string[], args: string[][], files: string[], closes: number, waits: number[] }> {
    const { post, backend, posted } = rig()
    const { pins, source } = carried()
    backend.files.set(DATABASE_FILE, new TextEncoder().encode('not a database'))
    const { loader, args } = failing(says)
    const uses: StoreUse[] = []
    const warned: string[] = []
    const waits: number[] = []
    let closes = 0
    const node = await startPageNode({ apiPort: 24_451, options: featureOptions(['add', 'pin']) }, {
      fs: createPageFs(backend), net: NO_NET, read: packedReader(pins, source), post, loader,
      closeOpen: async () => { closes += 1 }, onStore: (use) => { uses.push(use) }, warn: (line) => { warned.push(line) }, wait: async (ms) => { waits.push(ms) }
    })
    await node.finished
    return { posted, uses, warned, args, files: [...backend.files.keys()], closes, waits }
  }

  it('sets a damaged one aside and serves over a new one, with no failure said of it', async () => {
    const { posted, uses, warned, args, files, closes } = await run([MALFORMED])
    expect(uses).toEqual(['kept', 'new'])
    expect(posted, 'only the end of the run that served').toEqual([ENDED])
    expect(warned).toEqual([expect.stringContaining('damaged')])
    expect(files).toEqual([SET_ASIDE_FILE])
    expect(closes, 'what the ended run left open is closed before the file is moved').toBeGreaterThan(0)
    expect(args[1]).toEqual(args[0])
    expect(args[0]).toContain('--db')
  })

  it('serves with none when it goes on being held, and asks the node to keep nothing then', async () => {
    const { posted, uses, args, files, waits } = await run([LOCKED, LOCKED, LOCKED])
    expect(uses).toEqual(['kept', 'kept', 'kept', 'none'])
    expect(waits).toEqual([1000, 3000])
    expect(posted).toEqual([ENDED])
    expect(files, 'the store stays as it was').toEqual([DATABASE_FILE])
    expect(args[3]).not.toContain('--db')
    expect(args[3]).not.toContain('--pin-cap-bytes')
  })

  it('says a failure that is not the store\'s, once', async () => {
    const { posted, uses } = await run(['Error: something else\n'])
    expect(uses).toEqual(['kept'])
    expect(posted).toEqual([expect.objectContaining({ type: 'failed', stage: 'run' })])
  })
})
