// A WebAssembly file of this package, as the hidden page reads it: from the packet's own files, which the browser has checked against the packet's hash before it serves them. Nothing here names a Node module.

/** What a test replaces: how the WebAssembly is read and compiled. */
export interface WasmLoad {
  readonly readWasm?: (url: string) => Promise<ArrayBuffer>
  readonly compile?: (bytes: ArrayBuffer) => Promise<WebAssembly.Module>
}

/** Reads and compiles the file at `url`. `fetch` is the page's own, taken before a light client puts its own in front of it; `owner` names the client in a failure, which never names an address. */
export function pageWasm (fetch: (url: string) => Promise<Response>, owner: string, load: WasmLoad = {}): (url: string) => Promise<WebAssembly.Module> {
  const readWasm = load.readWasm ?? (async (url: string) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${owner}'s ${url.slice(url.lastIndexOf('/') + 1)} could not be read (${String(response.status)})`)
    return await response.arrayBuffer()
  })
  const compile = load.compile ?? (async (bytes: ArrayBuffer) => await WebAssembly.compile(bytes))
  return async (url) => await compile(await readWasm(url))
}

/** `make`, run at the first call and shared by every later one. A run that failed is made again by the next call: the page may have been given its files since. */
export function loadedOnce<T> (make: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | undefined
  return async () => {
    if (loaded === undefined) {
      const made = make()
      loaded = made
      made.catch(() => { if (loaded === made) loaded = undefined })
    }
    return await loaded
  }
}
