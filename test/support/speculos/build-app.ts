// Builds Ledger's Ethereum app for Speculos once, in Ledger's own builder image, into a cache outside the repository. README.md says what
// the spec does with it. Run it by hand to build ahead of a spec: `node test/support/speculos/build-app.ts`.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Ledger Wallet and Ledger's own clients need Ethereum 1.22.5 or later; an older app makes them quit it to look for an update online. */
export const ETHEREUM_VERSION = '1.22.5'
export const ETHEREUM_TAG = 'nanox_2.7.1_1.22.5_sdk_v26.6.2'
export const BUILDER_IMAGE = 'ghcr.io/ledgerhq/ledger-app-builder/ledger-app-builder-lite@sha256:9f6f8779096e551dac8ba080227ec21287f286d1866f2dee0929e21dbb480dd0'
const REPOSITORY = 'https://github.com/LedgerHQ/app-ethereum.git'
const MODEL = 'nanox'
const SDK_VARIABLE = 'NANOX_SDK'
const BUILD_TIMEOUT_MS = 20 * 60_000
const LOCK_STALE_MS = 25 * 60_000

/** Where the built app is kept: `ORIVON_SPECULOS_CACHE`, else `$XDG_CACHE_HOME/orivon-speculos`, else `~/.cache/orivon-speculos`. */
export function cacheDir (env: Readonly<Record<string, string | undefined>> = process.env): string {
  const chosen = env['ORIVON_SPECULOS_CACHE']
  if (chosen !== undefined && chosen !== '') return resolve(chosen)
  const base = env['XDG_CACHE_HOME']
  return join(base !== undefined && base !== '' ? base : join(homedir(), '.cache'), 'orivon-speculos')
}

export const elfName = (): string => `app-${ETHEREUM_VERSION}-${MODEL}-${BUILDER_IMAGE.slice(-12)}.elf`

/** The folder Speculos mounts: it holds the built apps and nothing else. */
export const appsDir = (cache: string = cacheDir()): string => join(cache, 'apps')

export function cloneArgs (directory: string): string[] {
  return ['clone', '--branch', ETHEREUM_TAG, '--depth', '1', '--recurse-submodules', '--shallow-submodules', REPOSITORY, directory]
}

/**
 * `docker run` arguments that build the app in Ledger's builder image, as the caller so the files stay theirs, capped so a build leaves the
 * machine usable. The SDK path is a variable of the image, so make runs through `sh -c`.
 */
export function buildArgs (sourceDir: string, user?: { readonly uid: number, readonly gid: number }): string[] {
  return [
    'run', '--rm', '--cpus', '2', '--memory', '3g',
    ...(user === undefined ? [] : ['--user', `${String(user.uid)}:${String(user.gid)}`]),
    '-v', `${sourceDir}:/app`, '-w', '/app', BUILDER_IMAGE,
    'sh', '-c', `make -j2 BOLOS_SDK=$${SDK_VARIABLE}`
  ]
}

const wait = async (ms: number): Promise<void> => { await new Promise((done) => setTimeout(done, ms)) }

/** One build at a time per cache: a second caller waits for the first and then finds the app. */
async function withLock<T> (cache: string, work: () => Promise<T>): Promise<T> {
  const lock = join(cache, '.build-lock')
  mkdirSync(cache, { recursive: true })
  for (let waited = 0; ; waited += 2_000) {
    try {
      mkdirSync(lock)
      break
    } catch {
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
      if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true })
      else if (waited > BUILD_TIMEOUT_MS) throw new Error(`another build of the Ethereum app holds ${lock}`)
      else await wait(2_000)
    }
  }
  try {
    return await work()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

async function build (cache: string, target: string): Promise<void> {
  const source = join(cache, `src-${ETHEREUM_TAG}`)
  rmSync(source, { recursive: true, force: true })
  try {
    await run('git', cloneArgs(source), { timeout: BUILD_TIMEOUT_MS })
    const user = process.getuid === undefined || process.getgid === undefined ? undefined : { uid: process.getuid(), gid: process.getgid() }
    await run('docker', buildArgs(source, user), { timeout: BUILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })
    const built = join(source, 'build', MODEL, 'bin', 'app.elf')
    if (!existsSync(built)) throw new Error(`the build did not produce ${built}`)
    mkdirSync(appsDir(cache), { recursive: true })
    // Written next to the target and renamed, so a reader never sees half an app.
    renameSync(built, `${target}.part`)
    renameSync(`${target}.part`, target)
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? '').trim().split('\n').slice(-12).join('\n')
    throw new Error(`building the Ethereum app ${ETHEREUM_VERSION} failed: ${error instanceof Error ? error.message : String(error)}${text === '' ? '' : `\n${text}`}`)
  } finally {
    rmSync(source, { recursive: true, force: true })
  }
}

/**
 * The path of the Ethereum app for the Nano X, built from Ledger's source at the pinned tag the first time and kept in the cache after.
 * The first call needs the network (the source, and the builder image) and takes a few minutes.
 */
export async function ensureEthereumApp (cache: string = cacheDir()): Promise<string> {
  const target = join(appsDir(cache), elfName())
  if (existsSync(target)) return target
  return await withLock(cache, async () => {
    if (!existsSync(target)) await build(cache, target)
    return target
  })
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  ensureEthereumApp().then((path) => { console.log(path) }, (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
