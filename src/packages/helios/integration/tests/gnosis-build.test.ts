import { describe, expect, it, vi } from 'vitest'
import { GNOSIS_FRAME } from '../../../../protocols/verifier-host/light-client/clock.js'
import { GNOSIS_FOLDER, GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH } from '../declaration.js'
import { pageGnosisFactory } from '../gnosis-build.js'

const options = { executionRpc: 'http://lane/execution', consensusRpc: 'http://lane/consensus', checkpoint: `0x${'ab'.repeat(32)}` }

function rig () {
  const started: unknown[][] = []
  class EthereumClient {
    constructor (...args: unknown[]) { started.push(args) }
  }
  const initSync = vi.fn()
  const imported: string[] = []
  const read: string[] = []
  const load = {
    importGlue: async (url: string) => { imported.push(url); return { initSync, EthereumClient } },
    readWasm: async (url: string) => { read.push(url); return new ArrayBuffer(8) },
    compile: async () => ({}) as WebAssembly.Module
  }
  return { started, initSync, imported, read, load }
}

describe('Gnosis Chain\'s build as the page loads it', () => {
  it('serves its glue from a folder named for the frames the clock lend looks for', () => {
    expect(GNOSIS_FOLDER).toBe(`/${GNOSIS_FRAME}`)
  })

  it('imports the glue and reads the WebAssembly from the page\'s own files, once for the page, and starts each client on the lane names and the checkpoint it is given', async () => {
    const { started, initSync, imported, read, load } = rig()
    const factory = pageGnosisFactory(async () => new Response(), load)
    await factory(options)
    await factory(options)
    expect(imported).toEqual([GNOSIS_GLUE_PATH])
    expect(read).toEqual([GNOSIS_WASM_PATH])
    expect(initSync).toHaveBeenCalledTimes(1)
    expect(started).toHaveLength(2)
    expect(started[0]).toEqual(['http://lane/execution', undefined, 'http://lane/consensus', 'gnosis', options.checkpoint, 'config'])
  })

  it('refuses a glue that is not the package, and tries again at the next start', async () => {
    const { load, imported } = rig()
    let first = true
    const factory = pageGnosisFactory(async () => new Response(), { ...load, importGlue: async (url) => { imported.push(url); if (first) { first = false; return {} } return await rig().load.importGlue(url) } })
    await expect(factory(options)).rejects.toThrow(/initSync and EthereumClient/)
    await expect(factory(options)).resolves.toBeDefined()
    expect(imported).toHaveLength(2)
  })

  it('says which file could not be read, without an address', async () => {
    const { load } = rig()
    const factory = pageGnosisFactory(async () => new Response('', { status: 404 }), { importGlue: load.importGlue, compile: load.compile })
    await expect(factory(options)).rejects.toThrow('the Gnosis Chain light client\'s index_bg.wasm could not be read (404)')
  })
})
