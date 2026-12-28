// The pure parts of the Ethereum app's build: where it is kept, and the commands that fetch and build it.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILDER_IMAGE, ETHEREUM_TAG, appsDir, buildArgs, cacheDir, cloneArgs, elfName } from '../build-app.ts'

// The cache is a folder of the machine the spec runs on, mounted into the container, so its paths are the host's: `resolve('/work')`
// is `D:\work` on Windows. The expectations below are read through the host's path module, never spelled as posix strings: only the
// folder ORIVON_SPECULOS_CACHE names is resolved, the others are joined.
describe('where the built app is kept', () => {
  it('is the folder ORIVON_SPECULOS_CACHE names, else a folder of the XDG cache, else of ~/.cache', () => {
    expect(cacheDir({ ORIVON_SPECULOS_CACHE: '/work/speculos', XDG_CACHE_HOME: '/xdg' })).toBe(resolve('/work/speculos'))
    expect(cacheDir({ XDG_CACHE_HOME: '/xdg' })).toBe(join('/xdg', 'orivon-speculos'))
    expect(cacheDir({ XDG_CACHE_HOME: '' })).toBe(join(homedir(), '.cache', 'orivon-speculos'))
    expect(cacheDir({})).toBe(join(homedir(), '.cache', 'orivon-speculos'))
  })

  it('names the app after its version and model, in a folder that holds nothing else', () => {
    expect(elfName()).toBe(`app-1.22.5-nanox-${BUILDER_IMAGE.slice(-12)}.elf`)
    expect(appsDir('/cache')).toBe(join('/cache', 'apps'))
  })
})

describe('the commands', () => {
  it('clones the pinned tag shallowly with its submodules', () => {
    expect(cloneArgs('/dest')).toEqual(['clone', '--branch', ETHEREUM_TAG, '--depth', '1', '--recurse-submodules', '--shallow-submodules', 'https://github.com/LedgerHQ/app-ethereum.git', '/dest'])
  })

  it('builds in Ledger\'s builder image with the Nano X SDK, capped to 2 cores and 3 GB, as the caller', () => {
    const args = buildArgs('/src', { uid: 1000, gid: 1001 })
    expect(args.slice(0, 7)).toEqual(['run', '--rm', '--cpus', '2', '--memory', '3g', '--user'])
    expect(args).toContain('1000:1001')
    expect(args).toContain('/src:/app')
    expect(args).toContain(BUILDER_IMAGE)
    expect(args.slice(-3)).toEqual(['sh', '-c', 'make -j2 BOLOS_SDK=$NANOX_SDK'])
    expect(buildArgs('/src')).not.toContain('--user')
  })
})
