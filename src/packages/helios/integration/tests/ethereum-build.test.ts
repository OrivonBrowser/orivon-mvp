import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn(async () => ({ request: async () => null, waitSynced: async () => {}, destroy: async () => {} })) }))
const { createHeliosProvider } = await import('@a16z/helios')
const { pageEthereumFactory } = await import('../ethereum-build.js')
const { ETHEREUM_WASM_PATH } = await import('../declaration.js')

const options = { executionRpc: 'http://lane/execution', consensusRpc: 'http://lane/consensus', checkpoint: `0x${'ab'.repeat(32)}` }
const module = {} as WebAssembly.Module

describe('Ethereum\'s build as the page loads it', () => {
  it('reads nothing until a client starts, then reads its own file once for all three networks and hands the module to the glue before the client is made', async () => {
    const order: string[] = []
    vi.mocked(createHeliosProvider).mockClear()
    const factory = pageEthereumFactory(async () => new Response(), () => { order.push('init') }, { readWasm: async (url) => { order.push(url); return new ArrayBuffer(8) }, compile: async () => module })
    expect(order).toEqual([])
    await factory('mainnet')(options)
    await factory('sepolia')(options)
    await factory('hoodi')(options)
    expect(order).toEqual([ETHEREUM_WASM_PATH, 'init'])
    expect(vi.mocked(createHeliosProvider).mock.calls.map(([config]) => (config as { network?: string }).network)).toEqual(['mainnet', 'sepolia', 'hoodi'])
  })

  it('says which file could not be read, makes no client, and reads it again at the next start', async () => {
    let status = 404
    vi.mocked(createHeliosProvider).mockClear()
    const factory = pageEthereumFactory(async () => new Response('', { status }), () => {}, { compile: async () => module })
    await expect(factory('mainnet')(options)).rejects.toThrow('the Ethereum light client\'s helios_bg.wasm could not be read (404)')
    expect(createHeliosProvider).not.toHaveBeenCalled()
    status = 200
    await expect(factory('mainnet')(options)).resolves.toBeDefined()
  })

  it('has a glue that takes the file the packet carries', async () => {
    const installed = resolve(__dirname, '../../../../../node_modules/@a16z/helios/pkg')
    const glue = await import(/* @vite-ignore */ resolve(installed, 'index.js')) as { initSync: (input: { module: WebAssembly.Module }) => unknown }
    const wasm = await WebAssembly.compile(readFileSync(resolve(installed, 'index_bg.wasm')))
    expect(() => glue.initSync({ module: wasm })).not.toThrow()
  }, 60_000)
})
