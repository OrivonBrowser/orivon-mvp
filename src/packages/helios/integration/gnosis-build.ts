// Gnosis Chain's light client as the page loads it: Orivon's own build of Helios (a `wasm-bindgen` module), served beside the page from the package's files. The files are part of the packet, so
// the browser has checked them against the packet's hash before it serves them, and the page imports the glue and compiles the WebAssembly from exactly those files. The glue is served from a folder
// named for its frames (`GNOSIS_FOLDER`), which is how the clock lend (`clock.ts`) tells this build's reads of the time from the page's own. Nothing here names a Node module.
import type { ClientFactory, Helios } from './light-client/client-factories.js'
import { glueOf, startGnosisClient } from './light-client/gnosis-build.js'
import type { Glue } from './light-client/gnosis-build.js'
import { GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH } from './declaration.js'
import { loadedOnce, pageWasm } from './page-wasm.js'
import type { WasmLoad } from './page-wasm.js'

/** What a test replaces: how the glue is imported, how the WebAssembly is read and compiled. */
export interface GnosisLoad extends WasmLoad {
  readonly importGlue?: (url: string) => Promise<unknown>
}

/**
 * The factory of Gnosis Chain's client: the glue and the WebAssembly are loaded when the first client starts, once for the page. A load that failed is tried again by the next start: the page may
 * have been given its files since. `fetch` is the page's own, taken before a light client puts its own in front of it.
 */
export function pageGnosisFactory (fetch: (url: string) => Promise<Response>, load: GnosisLoad = {}): ClientFactory {
  const importGlue = load.importGlue ?? (async (url: string) => await import(/* @vite-ignore */ url) as unknown)
  const wasm = pageWasm(fetch, 'the Gnosis Chain light client', load)
  const glue = loadedOnce(async (): Promise<Glue> => {
    const loaded = glueOf(await importGlue(GNOSIS_GLUE_PATH))
    loaded.initSync({ module: await wasm(GNOSIS_WASM_PATH) })
    return loaded
  })
  return async (options): Promise<Helios> => startGnosisClient(await glue(), options)
}
