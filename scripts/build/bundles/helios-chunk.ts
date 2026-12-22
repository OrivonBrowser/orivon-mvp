// Fails the build when the light client's clock correction could not reach a
// copy of Helios: `light-client/clock.ts` tells Helios apart by the frame its
// glue reads the time from, so every bundle that holds that glue is held to
// that pattern. In this build the glue is in the Helios package's page script.
import type { Plugin } from 'vite'
import { HELIOS_FRAME } from '../../../src/packages/helios/integration/light-client/clock.js'

/** The wasm-bindgen glue through which Helios reads the time, with the name its stack frame carries. */
export const CLOCK_GLUE = /([\w$]+\.wbg\.__wbg_now_\w+)\s*=\s*(function\s*\(\)\s*\{\s*(?:return Date\.now\(\);?|const (\w+) = Date\.now\(\);\s*return \3;?)\s*\})/g

/** One built script: `url` is what a stack frame of it names (a page's address, or a path under `out/`). */
export interface BuiltScript { readonly url: string, readonly code: string }

/** The frames `Date.now()` is read from in the scripts that hold Helios's glue, as V8 writes them. */
export function clockFrames (scripts: readonly BuiltScript[]): string[] {
  return scripts.flatMap(({ url, code }) => [...code.matchAll(CLOCK_GLUE)].map((glue) => `    at ${glue[1] ?? ''} (${url}:1:1)`))
}

/** Why the correction would not reach Helios in `scripts`, or undefined when it would. `copies` is how many they must hold, where the build knows. */
export function heliosClockProblem (scripts: readonly BuiltScript[], copies?: number): string | undefined {
  const frames = clockFrames(scripts)
  if (copies !== undefined && frames.length !== copies) return `the light client's clock correction needs Helios's Date.now() glue ${String(copies)} time(s) in ${scripts.map(({ url }) => url).join(', ')}, and it is there ${String(frames.length)} time(s)`
  const missed = frames.find((frame) => !HELIOS_FRAME.test(frame))
  return missed === undefined ? undefined : `the light client's clock correction would never reach Helios: HELIOS_FRAME (light-client/clock.ts) does not match its frame "${missed.trim()}"`
}

/** Holds the main build's own chunks to the same rule, should Helios ever be bundled into one. */
export function heliosChunk (): Plugin {
  return {
    name: 'orivon:helios-chunk',
    generateBundle (_options, bundle) {
      const chunks = Object.values(bundle).flatMap((output) => output.type === 'chunk' ? [{ url: `out/main/${output.fileName}`, code: output.code }] : [])
      const problem = heliosClockProblem(chunks)
      if (problem !== undefined) throw new Error(problem)
    }
  }
}
