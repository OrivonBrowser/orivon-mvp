// Gnosis Chain's light client as the page loads it: Orivon's own build of Helios (a `wasm-bindgen` module), served beside the page from the package's files. The files are part of the packet, so
// the browser has checked them against the packet's hash before it serves them, and the page imports the glue and compiles the WebAssembly from exactly those files. The glue is served from a folder
// named for its frames (`GNOSIS_FOLDER`), which is how the clock lend (`clock.ts`) tells this build's reads of the time from the page's own. Nothing here names a Node module.
import type { ClientFactory, Helios } from '../../../protocols/verifier-host/light-client/client-factories.js'
import { glueOf, startGnosisClient } from '../../../protocols/verifier-host/light-client/gnosis-build.js'
import type { Glue } from '../../../protocols/verifier-host/light-client/gnosis-build.js'
import { GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH } from './declaration.js'

/** What a test replaces: how the glue is imported, how the WebAssembly is read and compiled. */
export interface GnosisLoad {
  readonly importGlue?: (url: string) => Promise<unknown>
  readonly readWasm?: (url: string) => Promise<ArrayBuffer>
  readonly compile?: (bytes: ArrayBuffer) => Promise<WebAssembly.Module>
}

/**
 * The factory of Gnosis Chain's client: the glue and the WebAssembly are loaded when the first client starts, once for the page. A load that failed is tried again by the next start: the page may
 * have been given its files since. `fetch` is the page's own, taken before a light client puts its own in front of it.
 */
export function pageGnosisFactory (fetch: (url: string) => Promise<Response>, load: GnosisLoad = {}): ClientFactory {
  const importGlue = load.importGlue ?? (async (url: string) => await import(/* @vite-ignore */ url) as unknown)
  const readWasm = load.readWasm ?? (async (url: string) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`the Gnosis Chain light client's ${url.slice(url.lastIndexOf('/') + 1)} could not be read (${String(response.status)})`)
    return await response.arrayBuffer()
  })
  const compile = load.compile ?? (async (bytes: ArrayBuffer) => await WebAssembly.compile(bytes))
  let loaded: Promise<Glue> | undefined
  const load1 = async (): Promise<Glue> => {
    const glue = glueOf(await importGlue(GNOSIS_GLUE_PATH))
    glue.initSync({ module: await compile(await readWasm(GNOSIS_WASM_PATH)) })
    return glue
  }
  return async (options): Promise<Helios> => {
    if (loaded === undefined) {
      const made = load1()
      loaded = made
      made.catch(() => { if (loaded === made) loaded = undefined })
    }
    return startGnosisClient(await loaded, options)
  }
}
