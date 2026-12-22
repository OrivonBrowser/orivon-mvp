/**
 * Puts the main bundle's compiled form into a package (`src/main/launch/shipped-code.ts`): electron-builder calls
 * this before it packs each system and processor (`beforePack` in electron-builder.yml), after the ordinary build.
 *
 * Data is made only by the Electron that will load it, so a package for another system or processor than this
 * machine's gets none, and loses what an earlier pack left in out/. scripts/build/build-reuse.mjs removes the files
 * before every build, so no other build carries them.
 */
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The bundle, and the two files made for it: the names `shippedCodePaths` gives them. */
export const BUNDLE = 'out/main/index.js'
export const SHIPPED_FILES = [`${BUNDLE}.v8-data`, `${BUNDLE}.v8-data.json`]

/** electron-builder's `Arch`, by its number. */
const ARCHES = ['ia32', 'x64', 'armv7l', 'arm64', 'universal']

export function removeShippedFiles (root) {
  for (const file of SHIPPED_FILES) rmSync(join(root, file), { force: true })
}

function compileWithElectron (root) {
  const electron = createRequire(join(root, 'package.json'))('electron')
  const maker = fileURLToPath(new URL('./compile-bundle.mjs', import.meta.url))
  const { status, error } = spawnSync(electron, ['--no-warnings', maker, join(root, BUNDLE)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit'
  })
  if (status !== 0) throw new Error(`the compiled code of ${BUNDLE} could not be made`, { cause: error })
}

/**
 * @param {{ root: string, platform: string, arch: string, host?: { platform: string, arch: string },
 *   compile?: (root: string) => void, log?: (line: string) => void }} options `platform` and `arch` are the package's.
 */
export function shipCompiledCode ({ root, platform, arch, host = process, compile = compileWithElectron, log = console.log }) {
  removeShippedFiles(root)
  if (platform !== host.platform || arch !== host.arch) {
    log(`[orivon] no compiled code in this package: it is for ${platform} ${arch}, and this machine is ${host.platform} ${host.arch}`)
    return
  }
  compile(root)
}

/** electron-builder's hook. */
export default function beforePack (context) {
  shipCompiledCode({ root: context.packager.projectDir, platform: context.electronPlatformName, arch: ARCHES[context.arch] })
}
