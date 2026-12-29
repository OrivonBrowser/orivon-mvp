// Ethereum's light client, and its test networks', as the page loads it: the glue of `@a16z/helios` is in the page's script, and the WebAssembly is the file that package ships, carried by
// this packet and compiled here. The glue is given the module before the client's own factory runs, which then finds it ready. Nothing here names a Node module.
import { CLIENT_FACTORIES } from './light-client/client-factories.js'
import type { ClientFactory } from './light-client/client-factories.js'
import { ETHEREUM_WASM_PATH } from './declaration.js'
import { loadedOnce, pageWasm } from './page-wasm.js'
import type { WasmLoad } from './page-wasm.js'

/** The glue's own way to take a compiled module; a second call does nothing. */
export type InitSync = (input: { readonly module: WebAssembly.Module }) => unknown

/**
 * The factory of each network that runs Ethereum's build of Helios. The WebAssembly is read and compiled when the first client of any of them starts, once for the page, and a load that
 * failed is tried again by the next start. `fetch` is the page's own, taken before a light client puts its own in front of it.
 */
export function pageEthereumFactory (fetch: (url: string) => Promise<Response>, initSync: InitSync, load: WasmLoad = {}): (network: 'mainnet' | 'sepolia' | 'hoodi') => ClientFactory {
  const wasm = pageWasm(fetch, 'the Ethereum light client', load)
  const ready = loadedOnce(async () => { initSync({ module: await wasm(ETHEREUM_WASM_PATH) }) })
  return (network) => async (options) => {
    await ready()
    const make = CLIENT_FACTORIES[network]
    if (make === undefined) throw new Error(`no light client of this build follows ${network}`)
    return await make(options)
  }
}
