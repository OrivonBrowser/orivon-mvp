// The directories an `/@fs/` request may read in development (route.ts says which requests those are): the project's own `src/` and `node_modules/`.
// Each is named by its real path and by the project's own path to it, which differ when `node_modules` is a link to another checkout's, as it is in
// every parallel worktree. Vite reports a module by its real path but names its dependency cache, `node_modules/.vite/deps`, by the project's own, so
// a root named only one way refuses the other and a page that imports a package fails to load.
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

/** `path` with its links resolved, or as it is when the directory is not there (a checkout before its install), so the server still starts. */
function realOrPlain (path: string, realPath: (path: string) => string): string {
  try {
    return realPath(path)
  } catch {
    return path
  }
}

/** What `routeInternalRequest` is given as `devFsRoots`: `src/` and `node_modules/` of the project at `projectRoot`, each under both spellings. */
export function devFsRoots (projectRoot: string, realPath: (path: string) => string = realpathSync): string[] {
  const spelled = ['src', 'node_modules'].map((dir) => join(projectRoot, dir))
  return [...new Set(spelled.flatMap((path) => [path, realOrPlain(path, realPath)]))]
}
