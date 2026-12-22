// What the preload is told of the pinned Bare runtime, for `orivon.bare.versions`: the version and the systems it is
// pinned for, never the pin's files, sizes or hashes. The preload is built once for every architecture a package
// covers, so it picks its own system out of the list as it loads.

import pin from '../../resources/bare-runtime/bare-runtime.json' with { type: 'json' }

export interface BarePinned {
  readonly version: string
  /** `<platform>-<arch>`, as `process` names them. */
  readonly targets: readonly string[]
}

export const barePinned: BarePinned = {
  version: pin.version,
  targets: pin.targets.map((target) => `${target.platform}-${target.arch}`)
}
