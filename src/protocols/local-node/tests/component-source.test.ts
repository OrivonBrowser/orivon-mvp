import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import type { GetCoreModule } from '@orivon/shim/wasi-p2/run.js'
import { hasJspi, jspiWebAssembly } from '@orivon/shim/wasi/tests/support/jspi.js'
import { coreModuleFrom, keptComponent, loadComponentFrom, prepareComponent } from '../component-source.js'
import { PinMismatch, readPinned } from '../pinned-file.js'
import type { PinnedFile } from '../protocol.js'
import { install, sha } from './pinned-component.test-helpers.js'

let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'local-node-component-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

const NO_IMPORTS = {}

/** The checked reader a node reads its files through: the pinned files of `directory`. */
const readerOf = (pins: readonly PinnedFile[]) => async (file: string): Promise<Uint8Array> => await readPinned(directory, pins, file)

describe('coreModuleFrom', () => {
  it('refuses a name that is not a core module, even a pinned one', async () => {
    const pins = await install(directory, 'tour')
    await expect(coreModuleFrom(readerOf(pins), { ms: 0 })('tour.js')).rejects.toThrow(/core module/)
  })

  it('refuses a core module of the directory that is not pinned', async () => {
    const pins = (await install(directory, 'tour')).filter((pin) => pin.name !== 'tour.core2.wasm')
    await expect(coreModuleFrom(readerOf(pins), { ms: 0 })('tour.core2.wasm')).rejects.toBeInstanceOf(PinMismatch)
  })

  it.skipIf(!hasJspi)('compiles exactly the bytes it hashed, and counts the time', async () => {
    const pins = await install(directory, 'tour')
    const compiled = { ms: 0 }
    const compile = vi.spyOn(jspiWebAssembly, 'compile')
    const module = await coreModuleFrom(readerOf(pins), compiled, jspiWebAssembly)('tour.core2.wasm')
    expect(module).toBeInstanceOf(jspiWebAssembly.Module)
    expect(compile).toHaveBeenCalledTimes(1)
    expect(sha(compile.mock.calls[0]?.[0] as Uint8Array)).toBe(pins.find((pin) => pin.name === 'tour.core2.wasm')?.sha256)
    expect(compiled.ms).toBeGreaterThan(0)
    compile.mockRestore()
  })

  it.skipIf(!hasJspi)('compiles nothing from a core module that changed after it was pinned', async () => {
    const pins = await install(directory, 'tour')
    const core = await readFile(join(directory, 'tour.core2.wasm'))
    await writeFile(join(directory, 'tour.core2.wasm'), Buffer.concat([core, Buffer.from([0])]))
    const compile = vi.spyOn(jspiWebAssembly, 'compile')
    await expect(coreModuleFrom(readerOf(pins), { ms: 0 }, jspiWebAssembly)('tour.core2.wasm')).rejects.toBeInstanceOf(PinMismatch)
    expect(compile).not.toHaveBeenCalled()
    compile.mockRestore()
  })
})

describe('loadComponentFrom', () => {
  it('refuses a file that is not jco output, such as a fallback page', async () => {
    const page = Buffer.from('<!doctype html><title>404</title>')
    await writeFile(join(directory, 'local-node.js'), page)
    const pins = [{ name: 'local-node.js', bytes: page.length, sha256: sha(page) }]
    await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS)).rejects.toThrow(/not jco's output/)
  })

  it('refuses output transpiled without the host\'s asynchronous imports, naming the command', async () => {
    const pins = await install(directory, 'local-node', tourFixture().glue.replace(/([\w$]+)\.manuallyAsync\s*=\s*!0/g, 'void 0'))
    await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS)).rejects.toThrow(/jco transpile local-node\.wasm --name local-node/)
  })

  describe('the import a Swarm node has beyond WASI (orivon:node/chain)', () => {
    const lowered = (marked: boolean): string => `${tourFixture().glue}\nconst _chain = () => {};\n_chain.fnName = 'orivon:node/chain@0.1.0#request';${marked ? '\n_chain.manuallyAsync = true;' : ''}\n`

    it('is refused, naming it and the command that makes it asynchronous, when the output lowers it synchronously', async () => {
      const pins = await install(directory, 'swarm-node', lowered(false))
      const instantiate = vi.fn()
      const refusal = await loadComponentFrom(readerOf(pins), 'swarm-node', NO_IMPORTS, { instantiate }).then(() => '', (error: unknown) => (error as Error).message)
      expect(refusal).toMatch(/not transpiled for this host \(orivon:node\/chain#request\)/)
      expect(refusal).toMatch(/--async-imports 'orivon:node\/chain#request'/)
      expect(refusal).toMatch(/--async-imports 'wasi:io\/poll#poll'/)
      expect(instantiate).not.toHaveBeenCalled()
    })

    it('is let through when the output lowers it asynchronously', async () => {
      const pins = await install(directory, 'swarm-node', lowered(true))
      const instantiate = vi.fn(async () => { throw new Error('stop here') })
      await expect(loadComponentFrom(readerOf(pins), 'swarm-node', NO_IMPORTS, { instantiate })).rejects.toThrow('stop here')
      expect(instantiate).toHaveBeenCalledTimes(1)
    })
  })

  it('fails when the directory has no component', async () => {
    const pins: PinnedFile[] = [{ name: 'local-node.js', bytes: 1, sha256: 'a'.repeat(64) }]
    await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS)).rejects.toThrow(/ENOENT/)
  })

  it('does not import glue whose bytes are not the pinned ones', async () => {
    const pins = await install(directory, 'local-node')
    await writeFile(join(directory, 'local-node.js'), `${tourFixture().glue}\n// changed after it was pinned`)
    const instantiate = vi.fn()
    await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS, { instantiate })).rejects.toBeInstanceOf(PinMismatch)
    expect(instantiate).not.toHaveBeenCalled()
  })

  it('does not import glue that is not pinned', async () => {
    const pins = (await install(directory, 'local-node')).filter((pin) => pin.name !== 'local-node.js')
    await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS, { instantiate: vi.fn() })).rejects.toBeInstanceOf(PinMismatch)
  })

  describe('the glue\'s debug log', () => {
    const DEBUG_LOG = 'const _debugLog = (...args) => {\n    if (!globalThis?.process?.env?.JCO_DEBUG) { return; }\n    console.debug(...args);\n  };'
    const NO_OP = 'const _debugLog = () => {};'

    /** The glue text the loader hands to the instantiate step, for `glue` pinned as it is. */
    async function loaded (glue: string): Promise<string> {
      const pins = await install(directory, 'local-node', glue)
      let seen = ''
      const stop = new Error('stop here')
      await expect(loadComponentFrom(readerOf(pins), 'local-node', NO_IMPORTS, { instantiate: async (text) => { seen = text; throw stop } })).rejects.toBe(stop)
      return seen
    }

    afterEach(() => { vi.unstubAllEnvs() })

    it('is made a no-op when the glue defines it once and JCO_DEBUG is unset', async () => {
      vi.stubEnv('JCO_DEBUG', undefined)
      const base = tourFixture().glue
      expect(await loaded(`${base}\n  ${DEBUG_LOG}\n`)).toBe(`${base}\n  ${NO_OP}\n`)
    })

    it('is left as it is when the glue does not define it', async () => {
      vi.stubEnv('JCO_DEBUG', undefined)
      expect(await loaded(tourFixture().glue)).toBe(tourFixture().glue)
    })

    it('is left as it is when the glue defines it twice, since the edit would not be the one fixed edit', async () => {
      vi.stubEnv('JCO_DEBUG', undefined)
      const twice = `${tourFixture().glue}\n  ${DEBUG_LOG}\n  ${DEBUG_LOG}\n`
      expect(await loaded(twice)).toBe(twice)
    })

    it('is left as it is when JCO_DEBUG is set, so the glue can still log', async () => {
      vi.stubEnv('JCO_DEBUG', '1')
      const glue = `${tourFixture().glue}\n  ${DEBUG_LOG}\n`
      expect(await loaded(glue)).toBe(glue)
    })
  })
})

describe('prepareComponent', () => {
  const coresOf = (pins: readonly PinnedFile[]): string[] => pins.map((pin) => pin.name).filter((name) => name.endsWith('.wasm'))
  /** A glue that asks for every core module at each instantiation, as jco's does. */
  const askingFor = (cores: readonly string[]) => async () => vi.fn(async (getCoreModule: GetCoreModule) => {
    await Promise.all(cores.map(async (file) => await getCoreModule(file)))
    return { 'wasi:cli/run@0.2.0': { run: async function run () {} } }
  })

  /** The fixture pinned as it is, then `file` changed in one byte. */
  async function oneByteWrong (file: string): Promise<PinnedFile[]> {
    const pins = await install(directory, 'local-node')
    const bytes = await readFile(join(directory, file))
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1
    await writeFile(join(directory, file), bytes)
    return pins
  }

  it.skipIf(!hasJspi)('refuses a core module wrong in one byte that it read beside the glue, and instantiates nothing', async () => {
    const pins = await oneByteWrong('tour.core2.wasm')
    const glueInstantiate = vi.fn()
    await expect(prepareComponent(readerOf(pins), 'local-node', { instantiate: async () => glueInstantiate, wasm: jspiWebAssembly }, coresOf(pins))).rejects.toBeInstanceOf(PinMismatch)
    expect(glueInstantiate).not.toHaveBeenCalled()
  })

  it.skipIf(!hasJspi)('compiles each named core module once, however many times it is instantiated', async () => {
    const pins = await install(directory, 'local-node')
    const compile = vi.spyOn(jspiWebAssembly, 'compile')
    const prepared = await prepareComponent(readerOf(pins), 'local-node', { instantiate: askingFor(coresOf(pins)), wasm: jspiWebAssembly }, coresOf(pins))
    expect(compile).toHaveBeenCalledTimes(coresOf(pins).length)
    await prepared.load({})
    await prepared.load({})
    expect(compile).toHaveBeenCalledTimes(coresOf(pins).length)
    compile.mockRestore()
  })

  it('forgets a preparation that failed, so the next asks again, and keeps one that did not', async () => {
    const good = { load: vi.fn(), compileMs: 0 }
    const prepare = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(good)
    const kept = keptComponent(prepare)
    await expect(kept()).rejects.toThrow('no')
    expect(await kept()).toBe(good)
    expect(await kept()).toBe(good)
    expect(prepare).toHaveBeenCalledTimes(2)
  })
})
