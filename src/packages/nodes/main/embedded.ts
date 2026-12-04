// The bundle of the built-in network nodes, as the build left it in the browser's own code. The main build replaces the name below with the bundle as JSON text
// (electron.vite.config.ts, `embedPayload`) and fails when it cannot; a run that never went through that build has no such name, and the nodes then have no files to run.
import { embeddedBundleReader } from '../../../main/shipped-bundle/embedded.js'

declare const __ORIVON_BUILTIN_NODES_BUNDLE__: string

const embedded = embeddedBundleReader(() => __ORIVON_BUILTIN_NODES_BUNDLE__, 'this build carries no files for the built-in network nodes')

/** The bundle this build carries; throws when the build did not embed one. */
export const embeddedNodesBundle = embedded.bundle

/** The hash this build pinned the bundle under, or undefined when it embedded none: the rows are then described with nothing to be judged by. */
export const embeddedNodesBundleHash = embedded.hash
