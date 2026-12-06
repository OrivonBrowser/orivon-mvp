// How the node's glue becomes a module in the package's page. A page's `script-src` admits the files of its own origin and no `data:` or `blob:` script (`src/loader/serve/csp.ts`),
// so the loader's default, which imports the glue from a `data:` URL, is refused there. The page imports the glue from the URL its bundle serves it at instead. The loader has read
// that file through the checked reader just before (`loadComponentFrom`), so a file that is not the one the build pins ends the start before this import; the import itself runs
// the page's own pinned bundle, as the page's own script does.
import type { Instantiate } from '@orivon/shim/wasi-p2/run.js'
import type { LoaderSeams } from '../../../protocols/local-node/component-source.js'

export type ImportModule = (url: string) => Promise<unknown>

/** The loader's `instantiate` seam for a page: the glue, named by its file, is imported from `urlOf(file)`. */
export function glueFromOrigin (urlOf: (file: string) => string, load: ImportModule = async (url) => await import(/* @vite-ignore */ url)): NonNullable<LoaderSeams['instantiate']> {
  return async (_checked, file) => {
    const glue = await load(urlOf(file)) as { readonly instantiate?: unknown } | null
    if (typeof glue?.instantiate !== 'function') throw new Error(`${file} does not export \`instantiate\`, as jco's output for a component does`)
    return glue.instantiate as Instantiate
  }
}
