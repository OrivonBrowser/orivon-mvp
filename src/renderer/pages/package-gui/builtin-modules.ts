// The built-in packages that have a page of their own, in one list: the place core's renderer reaches them, and nowhere else. A package is added by one import and
// one line here; its code stays under src/packages/<name>/renderer/.
import { ipfsGui } from '../../../packages/ipfs/renderer/index.js'
import { swarmGui } from '../../../packages/swarm/renderer/index.js'
import type { PackageGuiModule } from './module.js'

export const BUILTIN_MODULES: readonly PackageGuiModule[] = [ipfsGui, swarmGui]
