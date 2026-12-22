// Gives Helios a chunk of its own in the main build, and fails the build when
// its glue is anywhere else: the light client's clock correction tells Helios
// apart by the path of the file its code runs from (light-client/clock.ts).
import type { Plugin } from 'vite'
import { HELIOS_CHUNK_NAME, HELIOS_FRAME } from '../../../src/protocols/verifier-host/light-client/clock.js'

const HELIOS_MODULE = /[\\/]node_modules[\\/]@a16z[\\/]helios[\\/]/
/** The wasm-bindgen glue through which Helios reads the time. */
const CLOCK_GLUE = /__wbg_now_\w+\s*=\s*function\s*\(\)\s*\{\s*return Date\.now\(\)/

export function heliosManualChunks (id: string): string | undefined {
  return HELIOS_MODULE.test(id) ? HELIOS_CHUNK_NAME : undefined
}

/** Why the built chunks would leave the clock correction without effect, or undefined when they would not. */
export function heliosChunkProblem (chunks: ReadonlyArray<{ readonly fileName: string, readonly code: string }>): string | undefined {
  const holding = chunks.filter((chunk) => CLOCK_GLUE.test(chunk.code)).map((chunk) => chunk.fileName)
  const [fileName] = holding
  if (holding.length !== 1 || fileName === undefined) {
    return `the light client's clock correction needs Helios's Date.now() glue in exactly one chunk, and it is in ${String(holding.length)}${holding.length === 0 ? '' : ` (${holding.join(', ')})`}`
  }
  if (!HELIOS_FRAME.test(`out/main/${fileName}`)) return `the light client's clock correction would never reach Helios: its Date.now() glue is built into out/main/${fileName}, which HELIOS_FRAME (light-client/clock.ts) does not match`
  return undefined
}

export function heliosChunk (): Plugin {
  return {
    name: 'orivon:helios-chunk',
    generateBundle (_options, bundle) {
      const chunks = Object.values(bundle).filter((output) => output.type === 'chunk')
      if (!chunks.some((chunk) => chunk.isEntry && chunk.name === 'verifier-host')) return
      const problem = heliosChunkProblem(chunks)
      if (problem !== undefined) throw new Error(problem)
    }
  }
}
