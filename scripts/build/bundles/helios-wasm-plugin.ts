// `@a16z/helios` publishes its library twice: `dist/`, which holds the WebAssembly as base64 text inside the script, and its source `lib.ts` over the glue in `pkg/`, which takes the module it is given.
// A page script is built from the second, so the script holds no copy of the WebAssembly and the page compiles the package's `.wasm` file (`integration/ethereum-build.ts`).
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/** What a page's entry imports to hand the glue its compiled module. */
export const HELIOS_GLUE = 'orivon:helios-glue'
/** The glue's fallback when it is given no module, which the bundler would inline as base64. */
export const GLUE_FALLBACK = "module_or_path = new URL('index_bg.wasm', import.meta.url);"

const GLUE_FILE = /\/node_modules\/@a16z\/helios\/pkg\/index\.js$/u

export function heliosWasmFile (root: string): Plugin {
  const installed = resolve(root, 'node_modules/@a16z/helios')
  return {
    name: 'orivon:helios-wasm-file',
    enforce: 'pre',
    resolveId (source) {
      if (source === '@a16z/helios') return resolve(installed, 'lib.ts')
      return source === HELIOS_GLUE ? resolve(installed, 'pkg/index.js') : null
    },
    transform (code, id) {
      if (!GLUE_FILE.test(id.replaceAll('\\', '/'))) return null
      const uses = code.split(GLUE_FALLBACK).length - 1
      if (uses !== 1) throw new Error(`${id} must name its own .wasm exactly once, not ${String(uses)} times`)
      return { code: code.replace(GLUE_FALLBACK, "throw new Error('the light client was not given its WebAssembly');"), map: null }
    }
  }
}
