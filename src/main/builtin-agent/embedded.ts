// The bundle of the built-in agent and its hash, as the build left them. The main build replaces the names below with the hash and with the
// bundle as JSON text, or, as long as it is, the name of the file beside the build that holds it (electron.vite.config.ts, `builtinAgent`) and fails when it cannot; a run that never went through that build has
// no such name, and the agent then has no files to run. README.md's Design notes say why the files are embedded and not shipped beside the code.
import { embeddedBundleReader } from '../shipped-bundle/embedded.js'

declare const __ORIVON_BUILTIN_AGENT_BUNDLE__: string
declare const __ORIVON_BUILTIN_AGENT_BUNDLE_HASH__: string

const embedded = embeddedBundleReader(() => __ORIVON_BUILTIN_AGENT_BUNDLE__, () => __ORIVON_BUILTIN_AGENT_BUNDLE_HASH__, 'this build carries no files for the built-in agent')

/** The bundle this build carries; throws when the build did not embed one. */
export const embeddedBundle = embedded.bundle

/** The hash this build pinned the bundle under, or undefined when it embedded none: the row is then described with nothing to be judged by. */
export const embeddedBundleHash = embedded.hash
