import { describe, expect, it } from 'vitest'
import { devFsRoots } from '../dev-fs-roots.js'
import { routeInternalRequest } from '../route.js'

const PROJECT = '/home/user/worktree'
const SHARED_MODULES = '/home/user/main-checkout/node_modules'

/** A worktree whose `node_modules` is a link to the main checkout's, the layout parallel worktrees share one install by. */
function linkedModules (path: string): string {
  return path === `${PROJECT}/node_modules` ? SHARED_MODULES : path
}

const reaches = (roots: readonly string[], file: string): boolean => routeInternalRequest(`orivon://settings/@fs${file}`, true, roots).kind === 'dev'

describe('devFsRoots', () => {
  it('reaches a file of a linked node_modules by the real path Vite reports a module by, and by the project\'s own path it names the dependency cache by', () => {
    const roots = devFsRoots(PROJECT, linkedModules)

    expect(reaches(roots, `${SHARED_MODULES}/vite/dist/client/env.mjs`)).toBe(true)
    expect(reaches(roots, `${PROJECT}/node_modules/.vite/deps/tldts.js`)).toBe(true)
    expect(reaches(roots, `${PROJECT}/src/protocols/address.ts`)).toBe(true)
  })

  it('reaches nothing outside the two directories, whichever way they are spelled', () => {
    const roots = devFsRoots(PROJECT, linkedModules)

    for (const file of [`${PROJECT}/package.json`, `${PROJECT}/.git/config`, '/home/user/main-checkout/package.json', `${SHARED_MODULES}-evil/x.js`, `${PROJECT}/node_modules-evil/x.js`, '/etc/passwd']) {
      expect(reaches(roots, file), file).toBe(false)
    }
  })

  it('is the two directories alone when nothing is linked', () => {
    expect(devFsRoots(PROJECT, (path) => path)).toEqual([`${PROJECT}/src`, `${PROJECT}/node_modules`])
  })

  it('names a directory that is not there by its plain path, as a checkout before its install does', () => {
    const missing = (): string => { throw Object.assign(new Error('no such directory'), { code: 'ENOENT' }) }

    expect(devFsRoots(PROJECT, missing)).toEqual([`${PROJECT}/src`, `${PROJECT}/node_modules`])
  })
})
