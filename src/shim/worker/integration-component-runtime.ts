// What a component's Worker holds: the real WebAssembly, the origin's private file system and the network's `fetch`, which a sealed
// host answers from the component's checked files alone.

import type { Instantiate } from '../wasi-p2/run.js'
import type { IntegrationComponentDeps } from './integration-component.js'
import { type OpfsDirectory, createOpfsFs } from './integration-opfs.js'

export async function workerDeps (): Promise<IntegrationComponentDeps> {
  const root = await navigator.storage.getDirectory() as unknown as OpfsDirectory
  const get = async (url: string): Promise<Response> => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url} is not served (${response.status})`)
    return response
  }
  return {
    wasm: WebAssembly,
    fs: createOpfsFs(root),
    fetchText: async (url) => await (await get(url)).text(),
    fetchBytes: async (url) => await (await get(url)).arrayBuffer(),
    loadGlue: async (url) => ((await import(/* @vite-ignore */ url)) as { instantiate: Instantiate }).instantiate
  }
}
