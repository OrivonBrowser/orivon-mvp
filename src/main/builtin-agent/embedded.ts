// The bundle of the built-in agent, as the build left it in the browser's own code. The main build replaces the name below with the
// bundle as JSON text (electron.vite.config.ts, `builtinAgent`) and fails when it cannot; a run that never went through that build has
// no such name, and the agent then has no files to run. README.md's Design notes say why the files are embedded and not shipped beside the code.
import type { EmbeddedBundle } from '../shipped-bundle/assemble.js'

declare const __ORIVON_BUILTIN_AGENT_BUNDLE__: string

/** The bundle this build carries; throws when the build did not embed one. */
export function embeddedBundle (): EmbeddedBundle {
  try {
    return JSON.parse(__ORIVON_BUILTIN_AGENT_BUNDLE__) as EmbeddedBundle
  } catch {
    throw new Error('this build carries no files for the built-in agent')
  }
}

/** The hash this build pinned the bundle under, or undefined when it embedded none: the row is then described with nothing to be judged by. */
export function embeddedBundleHash (): string | undefined {
  try {
    return embeddedBundle().bundleHash
  } catch {
    return undefined
  }
}
