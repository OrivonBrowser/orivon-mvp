// The bundle of the built-in web3:// integration, as the build left it in the browser's own code. The main build replaces the name below with the
// bundle as JSON text (electron.vite.config.ts, `embedBundle`) and fails when it cannot; a run that never went through that build has no such
// name, and web3:// then has no files to run. `../builtin-agent/README.md`'s Design notes say why the files are embedded and not shipped beside the code.
import type { EmbeddedBundle } from '../../../main/shipped-bundle/assemble.js'

declare const __ORIVON_BUILTIN_WEB3_BUNDLE__: string

/** The bundle this build carries; throws when the build did not embed one. */
export function embeddedWeb3Bundle (): EmbeddedBundle {
  try {
    return JSON.parse(__ORIVON_BUILTIN_WEB3_BUNDLE__) as EmbeddedBundle
  } catch {
    throw new Error('this build carries no files for web3://')
  }
}

/** The hash this build pinned the bundle under, or undefined when it embedded none: the row is then described with nothing to be judged by. */
export function embeddedWeb3BundleHash (): string | undefined {
  try {
    return embeddedWeb3Bundle().bundleHash
  } catch {
    return undefined
  }
}
