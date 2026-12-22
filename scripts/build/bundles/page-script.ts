// One page script of a shipped integration, bundled from its source into a single file with nothing to load beside it: the hidden page of a
// built-in integration loads exactly the files its pinned bundle holds. It is ASCII alone, which V8 keeps at one byte a character.
import { resolve } from 'node:path'
import { build } from 'vite'
import type { Plugin } from 'vite'
import { asciiOutput } from './ascii-output-plugin.js'
import { heliosWasmFile } from './helios-wasm-plugin.js'
import { licenceNotices } from './licence-notices-plugin.js'

export async function pageScript (root: string, source: string, name: string, plugins: Plugin[] = []): Promise<string> {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'warn',
    // The packages the page script bundles ship inside the main build's embedded text, so their licence texts go in THIRD-PARTY-NOTICES.txt.
    plugins: [heliosWasmFile(root), licenceNotices(root), ...plugins, asciiOutput()],
    // The WASI host of the Node shim, which a node's page runs, reads `path/posix`, and a page has no `path`; a page has no `zlib` either.
    resolve: { alias: { 'path/posix': 'path-browserify', 'node:zlib': resolve(root, 'scripts/build/bundles/page-zlib.ts') } },
    build: {
      write: false,
      minify: false,
      target: 'chrome120',
      lib: { entry: resolve(root, source), formats: ['iife'], name, fileName: () => 'page.js' }
    }
  })
  const chunks = [result].flat().flatMap((out) => 'output' in out ? out.output : []).filter((output) => output.type === 'chunk')
  const [chunk] = chunks
  if (chunks.length !== 1 || chunk === undefined) throw new Error(`bundling ${source} produced ${String(chunks.length)} chunks, not one`)
  return chunk.code
}
