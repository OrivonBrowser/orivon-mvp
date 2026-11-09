import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { PinMismatch } from '../../../local-node/pinned-file.js'
import type { PinnedFile } from '../../../local-node/protocol.js'
import type { ClientBuild } from '../../protocol.js'
import { installHeliosClock, pinGnosisClock, resetHeliosClock, setHeliosClockLead } from '../clock.js'
import { GNOSIS_GLUE, GNOSIS_WASM, GnosisProvider, glueModuleUrl, gnosisFactory, loadGnosisBuild } from '../gnosis-build.js'
import type { ClientOptions } from '../client-factories.js'

const GLUE = Buffer.from('export const glue = 1\n')
const WASM = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
const pin = (name: string, bytes: Buffer): PinnedFile => ({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
const OPTIONS: ClientOptions = { executionRpc: 'https://exec.invalid', consensusRpc: 'https://beacon.invalid', checkpoint: `0x${'ab'.repeat(32)}` }

let directory: string
let build: ClientBuild

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'gnosis-build-'))
  await writeFile(join(directory, GNOSIS_GLUE), GLUE)
  await writeFile(join(directory, GNOSIS_WASM), WASM)
  build = { directory, files: [pin(GNOSIS_GLUE, GLUE), pin(GNOSIS_WASM, WASM)] }
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

/** A glue namespace that records what the build does with it. */
function fakeGlue (): { namespace: Record<string, unknown>, constructed: unknown[][], initialised: unknown[] } {
  const constructed: unknown[][] = []
  const initialised: unknown[] = []
  class EthereumClient {
    constructor (...args: unknown[]) { constructed.push(args) }
    chain_id (): number { return 100 }
  }
  return { namespace: { initSync: (input: unknown) => { initialised.push(input) }, EthereumClient }, constructed, initialised }
}

describe('loadGnosisBuild', () => {
  it('imports the glue and compiles the module from the bytes that were hashed, and starts a client from the options it is given', async () => {
    const glue = fakeGlue()
    const sources: Buffer[] = []
    const compiled: Buffer[] = []
    const loaded = await loadGnosisBuild(build, {
      importGlue: async (source) => { sources.push(source); return glue.namespace },
      compile: async (bytes) => { compiled.push(bytes); return 'module' as never }
    })
    expect(sources).toEqual([GLUE])
    expect(compiled).toEqual([WASM])
    expect(glue.initialised).toEqual([{ module: 'module' }])
    expect(loaded.start(OPTIONS)).toBeInstanceOf(GnosisProvider)
    expect(glue.constructed).toEqual([[OPTIONS.executionRpc, undefined, OPTIONS.consensusRpc, 'gnosis', OPTIONS.checkpoint, 'config']])
  })

  it('refuses a glue whose bytes are not the ones pinned, and never imports it', async () => {
    await writeFile(join(directory, GNOSIS_GLUE), 'export const glue = 2\n')
    const importGlue = vi.fn(async () => fakeGlue().namespace)
    await expect(loadGnosisBuild(build, { importGlue, compile: async () => 'module' as never })).rejects.toBeInstanceOf(PinMismatch)
    expect(importGlue).not.toHaveBeenCalled()
  })

  it('refuses a WebAssembly file whose bytes are not the ones pinned, and never compiles it', async () => {
    await writeFile(join(directory, GNOSIS_WASM), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 1]))
    const compile = vi.fn(async () => 'module' as never)
    await expect(loadGnosisBuild(build, { importGlue: async () => fakeGlue().namespace, compile })).rejects.toBeInstanceOf(PinMismatch)
    expect(compile).not.toHaveBeenCalled()
  })

  it('refuses a build that does not pin the glue', async () => {
    await expect(loadGnosisBuild({ directory, files: [pin(GNOSIS_WASM, WASM)] }, { importGlue: async () => fakeGlue().namespace })).rejects.toBeInstanceOf(PinMismatch)
  })

  it('refuses a glue that is not the package: the exports it needs are missing', async () => {
    await expect(loadGnosisBuild(build, { importGlue: async () => ({}), compile: async () => 'module' as never })).rejects.toThrow('index.js does not export initSync and EthereumClient')
  })
})

describe('gnosisFactory', () => {
  const seamsOf = (): { importGlue: Mock<(source: Buffer) => Promise<unknown>>, compile: Mock<(bytes: Buffer) => Promise<WebAssembly.Module>> } => ({
    importGlue: vi.fn(async () => fakeGlue().namespace),
    compile: vi.fn(async () => 'module' as never)
  })

  it('loads the build once for any number of clients', async () => {
    const seams = seamsOf()
    const factory = gnosisFactory(seams)
    await factory({ ...OPTIONS, build })
    await factory({ ...OPTIONS, build })
    expect(seams.importGlue).toHaveBeenCalledTimes(1)
  })

  it('fails a start that was given no files, with a reason, rather than loading anything', async () => {
    const seams = seamsOf()
    await expect(gnosisFactory(seams)(OPTIONS)).rejects.toThrow('the Gnosis Chain light client has no files to load')
    expect(seams.importGlue).not.toHaveBeenCalled()
  })

  it('loads again after a load that failed, because the files may have been put right', async () => {
    const seams = seamsOf()
    const factory = gnosisFactory(seams)
    const original = await import('node:fs/promises').then(async (fs) => await fs.readFile(join(directory, GNOSIS_GLUE)))
    await writeFile(join(directory, GNOSIS_GLUE), 'tampered')
    await expect(factory({ ...OPTIONS, build })).rejects.toBeInstanceOf(PinMismatch)
    await writeFile(join(directory, GNOSIS_GLUE), original)
    await factory({ ...OPTIONS, build })
    expect(seams.importGlue).toHaveBeenCalledTimes(1)
  })

  it('loads the files of another directory when it is given another', async () => {
    const seams = seamsOf()
    const factory = gnosisFactory(seams)
    await factory({ ...OPTIONS, build })
    const other = await mkdtemp(join(tmpdir(), 'gnosis-build-other-'))
    try {
      await writeFile(join(other, GNOSIS_GLUE), GLUE)
      await writeFile(join(other, GNOSIS_WASM), WASM)
      await factory({ ...OPTIONS, build: { directory: other, files: build.files } })
      expect(seams.importGlue).toHaveBeenCalledTimes(2)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })
})

describe('GnosisProvider', () => {
  function clientOf (methods: Record<string, (...args: unknown[]) => unknown>): { provider: GnosisProvider, calls: Array<[string, unknown[]]> } {
    const calls: Array<[string, unknown[]]> = []
    const client: Record<string, (...args: unknown[]) => unknown> = { chain_id: () => 100 }
    for (const [name, fn] of Object.entries(methods)) client[name] = (...args) => { calls.push([name, args]); return fn(...args) }
    return { provider: new GnosisProvider(client), calls }
  }

  it('answers eth_chainId from the chain the client follows, in hexadecimal', async () => {
    expect(await clientOf({}).provider.request({ method: 'eth_chainId' })).toBe('0x64')
  })

  it('turns a request into a call of the client method, with exactly the parameters it takes', async () => {
    const { provider, calls } = clientOf({ get_balance: async () => '0x10', get_block_number: async () => 5 })
    expect(await provider.request({ method: 'eth_getBalance', params: ['0xabc', 'latest', 'extra'] })).toBe('0x10')
    expect(await provider.request({ method: 'eth_blockNumber', params: ['ignored'] })).toBe(5)
    expect(calls).toEqual([['get_balance', ['0xabc', 'latest']], ['get_block_number', []]])
  })

  it('writes a balance and a count as the JSON-RPC writes them, where the build gives a decimal string and a number', async () => {
    const { provider } = clientOf({ get_balance: async () => '40468937782008762008134346', get_transaction_count: async () => 1 })
    expect(await provider.request({ method: 'eth_getBalance', params: ['0xabc', 'latest'] })).toBe('0x2179a18358ab3f3840e2ca')
    expect(await provider.request({ method: 'eth_getTransactionCount', params: ['0xabc', 'latest'] })).toBe('0x1')
  })

  it('passes every other answer on as the build gave it', async () => {
    const receipt = new Map<string, unknown>([['gasUsed', '0x5208'], ['effectiveGasPrice', '0x3b9aca00'], ['blobGasUsed', '0x20000']])
    const { provider } = clientOf({ get_block_number: async () => '0x2ede17e', get_transaction_receipt: async () => receipt, estimate_gas: async () => '0x5208' })
    expect(await provider.request({ method: 'eth_blockNumber' })).toBe('0x2ede17e')
    expect(await provider.request({ method: 'eth_getTransactionReceipt', params: ['0x1'] })).toEqual({ gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', blobGasUsed: '0x20000' })
    expect(await provider.request({ method: 'eth_estimateGas', params: [{}] })).toBe('0x5208')
  })

  it('passes a missing parameter as undefined, so the client takes its default', async () => {
    const { provider, calls } = clientOf({ call: async () => '0x' })
    await provider.request({ method: 'eth_call', params: [{ to: '0xabc' }] })
    expect(calls[0]).toEqual(['call', [{ to: '0xabc' }, undefined, undefined]])
  })

  it('turns a Map the client answers, nested ones and lists of them included, into plain objects', async () => {
    const receipt = new Map<string, unknown>([['status', '0x1'], ['logs', [new Map([['data', '0x']])]], ['gone', undefined]])
    const { provider } = clientOf({ get_transaction_receipt: async () => receipt, get_logs: async () => [new Map([['a', 1]])], get_transaction_by_hash: async () => undefined })
    expect(await provider.request({ method: 'eth_getTransactionReceipt', params: ['0x1'] })).toEqual({ status: '0x1', logs: [{ data: '0x' }] })
    expect(await provider.request({ method: 'eth_getLogs', params: [{}] })).toEqual([{ a: 1 }])
    expect(await provider.request({ method: 'eth_getTransactionByHash', params: ['0x1'] })).toBeUndefined()
  })

  it('refuses a method it has no call for, in words that name it', async () => {
    await expect(clientOf({}).provider.request({ method: 'eth_sendRawTransaction', params: ['0x'] })).rejects.toThrow('method not supported: eth_sendRawTransaction')
    await expect(clientOf({}).provider.request({ method: 'constructor' })).rejects.toThrow('method not supported: constructor')
  })

  it('throws an Error whose text is the client\'s, whatever it threw', async () => {
    const { provider } = clientOf({ get_code: async () => { throw 'execution reverted' } })
    const failure = await provider.request({ method: 'eth_getCode', params: ['0x1', 'latest'] }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('execution reverted')
  })

  it('shuts the client down and frees it once, and answers nothing afterwards', async () => {
    const shutdown = vi.fn(async () => {})
    const free = vi.fn()
    const provider = new GnosisProvider({ chain_id: () => 100, shutdown, free })
    await provider.destroy()
    await provider.destroy()
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(free).toHaveBeenCalledTimes(1)
    await expect(provider.request({ method: 'eth_chainId' })).rejects.toThrow('Provider has been shut down')
  })

  it('waits for the client to sync', async () => {
    const wait = vi.fn(async () => {})
    await new GnosisProvider({ chain_id: () => 100, wait_synced: wait }).waitSynced()
    expect(wait).toHaveBeenCalledTimes(1)
  })
})

describe('glueModuleUrl', () => {
  afterEach(() => { resetHeliosClock() })

  it('names the frames of the glue so that the clock lent to Helios, and the one a test pins, reach the Gnosis build and nothing else', async () => {
    installHeliosClock()
    const glue = await import(/* @vite-ignore */ glueModuleUrl(Buffer.from('export const now = () => Date.now()'))) as { now: () => number }
    setHeliosClockLead(120_000, 'gnosis')
    expect(glue.now() - Date.now()).toBeGreaterThan(119_000)
    pinGnosisClock(1_700_000_000_000)
    expect(glue.now()).toBe(1_700_000_000_000)
    expect(Math.abs(Date.now() - new Date().getTime())).toBeLessThan(1_000)
  })

  it('carries the glue\'s bytes, whole, as a module a loader can read back', async () => {
    const source = Buffer.from('export const answer = 42 // \u00e9\n')
    const url = glueModuleUrl(source)
    expect(url.startsWith('data:text/javascript;')).toBe(true)
    expect(Buffer.from(url.slice(url.indexOf('base64,') + 7), 'base64')).toEqual(source)
    expect(((await import(/* @vite-ignore */ url)) as { answer: number }).answer).toBe(42)
  })
})
