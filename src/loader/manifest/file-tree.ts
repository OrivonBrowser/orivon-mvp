// The files of one bundle have to fit on one disk, where a name is a file or a folder, never both.

import { collisionKey } from '../../broker/policy/canonical-path.js'

/** The first path that is also the folder of another, or undefined. Compared as the same file is on any system, or `asWritten`. */
export function fileThatIsAlsoAFolder (paths: readonly string[], asWritten = false): string | undefined {
  const keys = new Map(paths.map((path) => [asWritten ? path : collisionKey(path), path]))
  for (const key of keys.keys()) {
    for (let slash = key.indexOf('/'); slash !== -1; slash = key.indexOf('/', slash + 1)) {
      const file = keys.get(key.slice(0, slash))
      if (file !== undefined) return file
    }
  }
  return undefined
}
