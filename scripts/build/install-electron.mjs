/**
 * Fetches Electron's binary during `npm install`.
 *
 * Electron 44 dropped its own postinstall hook: `npm install` now brings down
 * the JS wrapper alone, and the ~280 MB binary arrives lazily, on the first
 * `require('electron')`. electron-vite never makes that call -- it reads
 * `node_modules/electron/path.txt` itself and throws `Electron uninstall` when
 * the file is absent -- so on a fresh clone `npm run dev` and `npm run start`
 * both fail before a window is ever opened, naming neither the cause nor the
 * cure. Running the installer here puts the download back where a contributor
 * already expects it, and keeps it idempotent: electron's own install.js exits
 * early once the binary matches the installed version.
 *
 * The same hook then sets the binary's fuses that a package sets and a run from source
 * depends on (`setCheckoutFuses`): the file-protocol fuse off (ADR-0059) and cookie
 * encryption on. `--fuses` sets them alone, which `npm start` does before every launch.
 *
 * Set ELECTRON_SKIP_BINARY_DOWNLOAD=1 to opt out. Nothing in this repo does:
 * the unit suite reaches Electron's own lazy downloader through
 * test/support/launch-electron.mjs, so a skip here only moves the download later.
 */
import { spawnSync } from 'node:child_process'
import { chmod, copyFile, cp, realpath, rename, rm, stat } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'

const SKIP = 'ELECTRON_SKIP_BINARY_DOWNLOAD'

/**
 * Where electron's own installer lives, or `undefined` when the package is not
 * there to be found. Resolved rather than hardcoded to `node_modules/electron/`
 * because a worktree reaches its dependencies through a symlink
 * (`parallel-work.md`), and a hoisted or nested layout puts it elsewhere again.
 *
 * @param {string} [from] Module URL to resolve relative to.
 * @returns {string | undefined}
 */
export function resolveInstaller (from = import.meta.url) {
  try {
    return createRequire(from).resolve('electron/install.js')
  } catch {
    return undefined
  }
}

/**
 * What this hook should do, decided without doing any of it.
 *
 * @param {Record<string, string | undefined>} env Environment to read.
 * @param {(from?: string) => string | undefined} [resolve] Installer lookup.
 * @returns {{ action: 'skip' | 'absent' | 'install', installer?: string }}
 *   `absent` is a success: `npm install --omit=dev` reaches this hook too, and
 *   electron is a devDependency.
 */
export function electronInstallPlan (env, resolve = resolveInstaller) {
  if (env[SKIP]) return { action: 'skip' }

  const installer = resolve()
  if (installer === undefined) return { action: 'absent' }

  return { action: 'install', installer }
}

/**
 * The Electron executable the installer put in place, or `undefined` when `path.txt` is missing.
 *
 * @param {string} installer Path of electron's `install.js`.
 * @returns {string | undefined}
 */
export function electronBinaryPath (installer) {
  const base = dirname(installer)
  try {
    const relative = readFileSync(join(base, 'path.txt'), 'utf8').trim()
    return relative === '' ? undefined : join(base, 'dist', relative)
  } catch {
    return undefined
  }
}

/**
 * The fuses a checkout's binary takes from a package, by their `electron-builder.yml` names. With the
 * file-protocol fuse off, a `file:` page gets no more reach than a web page does (ADR-0059). With cookie
 * encryption on, the cookie store is written as a package writes it (ADR-0057). Encryption is one-way per
 * profile: a binary without the fuse reads none of the cookies an encrypting binary wrote and deletes them, so
 * every site the profile was signed in to is signed out.
 */
export const CHECKOUT_FUSES = Object.freeze({ grantFileProtocolExtraPrivileges: false, enableCookieEncryption: true })

/** A fuse's state byte in the wire: ASCII '1' and '0'. */
const ON = 49
const OFF = 48

/** The wire index of a fuse named as `electron-builder.yml` names it (`FuseV1Options` capitalises the first letter). */
const indexOf = (FuseV1Options, name) => FuseV1Options[name[0].toUpperCase() + name.slice(1)]

async function flipWithFuses (path) {
  const { flipFuses, FuseV1Options, FuseVersion } = await import('@electron/fuses')
  const config = { version: FuseVersion.V1 }
  for (const [name, on] of Object.entries(CHECKOUT_FUSES)) config[indexOf(FuseV1Options, name)] = on
  await flipFuses(path, config)
}

async function fusesMatch (path) {
  const { getCurrentFuseWire, FuseV1Options } = await import('@electron/fuses')
  const wire = await getCurrentFuseWire(path)
  return Object.entries(CHECKOUT_FUSES).every(([name, on]) => wire[indexOf(FuseV1Options, name)] === (on ? ON : OFF))
}

/**
 * The `.app` bundle an executable inside one belongs to, or undefined. On macOS the fuse wire is in the bundle's
 * framework, which the bundle's signature covers, so the whole bundle is copied, changed and signed again.
 * @param {string} binary
 */
export function appBundleOf (binary) {
  const at = binary.lastIndexOf(`.app${sep}Contents${sep}`)
  return at === -1 ? undefined : binary.slice(0, at + '.app'.length)
}

/**
 * Signs a changed bundle again, ad hoc, as `@electron/fuses` does for an arm64 app: macOS runs no code whose
 * signature no longer matches it.
 * @param {string} bundle
 */
function signAdHoc (bundle) {
  const result = spawnSync('codesign', ['--sign', '-', '--force', '--preserve-metadata=entitlements,requirements,flags,runtime', '--deep', bundle], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`codesign could not sign the changed bundle: ${(result.stderr || result.error?.message || `status ${String(result.status)}`).trim()}`)
}

/** The file holding the fuse wire: the executable, or on macOS the framework binary in its bundle. */
const wireFileOf = (binary, bundle) => bundle === undefined
  ? binary
  : join(bundle, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')

/**
 * Sets the binary's `CHECKOUT_FUSES`, writing a new copy and renaming it over the original: a worktree's
 * `node_modules` is a hard-linked copy of another checkout's, so a write in place would change that checkout's
 * binary too (and fail with ETXTBSY while it runs). On Linux and Windows the copy is the executable; Windows
 * refuses the rename while that executable runs, which fails the flip and leaves it as it was. On macOS it is
 * the `.app` bundle, signed again ad hoc before it replaces the original.
 *
 * @param {object} options
 * @param {string} options.binary The Electron executable.
 * @param {string} options.checkoutRoot The checkout this script belongs to; a binary outside it is refused.
 * @param {NodeJS.Platform} [options.platform]
 * @param {(path: string) => Promise<void>} [options.flip] Sets the fuses of the Electron executable at `path`.
 * @param {(path: string) => Promise<boolean>} [options.match] Whether the executable at `path` has them set already.
 * @param {(bundle: string) => void} [options.sign] Signs a changed macOS bundle again.
 * @returns {Promise<{ status: 'already-set' | 'flipped' | 'refused' | 'failed', reason?: string }>}
 */
export async function setCheckoutFuses ({
  binary, checkoutRoot, platform = process.platform, flip = flipWithFuses, match = fusesMatch, sign = signAdHoc
}) {
  const bundle = platform === 'darwin' ? appBundleOf(binary) : undefined
  if (platform === 'darwin' && bundle === undefined) {
    return { status: 'refused', reason: `the Electron binary is not inside an .app bundle (${binary})` }
  }
  const target = bundle ?? binary
  const tmp = bundle === undefined ? `${binary}.fuse-tmp` : join(dirname(bundle), `fuse-tmp-${basename(bundle)}`)
  const old = bundle === undefined ? undefined : join(dirname(bundle), `fuse-old-${basename(bundle)}`)
  try {
    const [realTarget, realRoot] = await Promise.all([realpath(target), realpath(checkoutRoot)])
    if (!realTarget.startsWith(realRoot + sep)) {
      return {
        status: 'refused',
        reason: `the Electron binary is outside this checkout (${realTarget}); flipping it would change a binary other checkouts share`
      }
    }
    if (await match(binary)) return { status: 'already-set' }

    const wire = wireFileOf(binary, bundle)
    const before = await stat(wire, { bigint: true })
    try {
      if (bundle === undefined) {
        await copyFile(binary, tmp)
        await chmod(tmp, Number(before.mode) & 0o7777)
        await flip(tmp)
        await rename(tmp, binary)
      } else {
        await rm(tmp, { recursive: true, force: true })
        await cp(bundle, tmp, { recursive: true, verbatimSymlinks: true })
        await flip(join(tmp, relative(bundle, binary)))
        sign(tmp)
        await rename(bundle, old)
        try {
          await rename(tmp, bundle)
        } catch (error) {
          await rename(old, bundle)
          throw error
        }
        await rm(old, { recursive: true, force: true })
      }
    } catch (error) {
      await rm(tmp, { recursive: true, force: true })
      throw error
    }
    if ((await stat(wire, { bigint: true })).ino === before.ino) {
      return { status: 'failed', reason: 'the binary kept its inode, so it was not replaced' }
    }
    return { status: 'flipped' }
  } catch (error) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Sets the fuses of the binary `installer` put in place and says what happened.
 *
 * @param {string} installer Path of electron's `install.js`.
 * @returns {Promise<'already-set' | 'flipped' | 'refused' | 'failed' | 'absent'>}
 */
async function reportFuses (installer) {
  const binary = electronBinaryPath(installer)
  if (binary === undefined) return 'absent'
  const checkoutRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const { status, reason } = await setCheckoutFuses({ binary, checkoutRoot })
  if (status === 'refused' || status === 'failed') {
    const until = status === 'failed' ? 'until `npm run install:electron` sets them' : 'until the reason above no longer holds'
    console.warn(`\nElectron binary: its fuses are not set as a package sets them (${reason}).\nA run from this checkout may open no local files, and may lose every cookie a package wrote to a profile they share, ${until}.\n`)
  } else {
    console.log(`Electron binary: fuses set as a package sets them (${status}).`)
  }
  return status
}

if (isInvokedDirectly(import.meta.url)) {
  const plan = electronInstallPlan(process.env)

  if (process.argv.includes('--fuses')) {
    // `npm start` launches this checkout's binary on a profile whose cookies are encrypted (ADR-0057), so it sets the
    // fuses first, and launches nothing unless they are set: a binary without cookie encryption deletes every cookie
    // the profile holds. With no binary there is nothing to launch, and `electron-vite preview` says so.
    const installer = resolveInstaller()
    const status = installer === undefined ? 'absent' : await reportFuses(installer)
    if (status === 'failed' || status === 'refused') process.exit(1)
  } else if (plan.action === 'skip') {
    console.log(`Electron binary: not fetched, ${SKIP} is set.`)
  } else if (plan.action === 'absent') {
    console.log('Electron binary: not fetched, the electron package is not installed.')
  } else {
    const { status } = spawnSync(process.execPath, [plan.installer], { stdio: 'inherit' })

    if (status !== 0) {
      console.error(
        "\nElectron's binary did not install, so `npm run dev` and `npm run start`" +
        '\nwill fail with "Electron uninstall". Re-run it on its own with' +
        `\n\`npm run install:electron\`, or set ${SKIP}=1 if this machine never` +
        '\nneeds to launch the app.\n'
      )
      process.exit(1)
    }

    console.log('Electron binary: ready.')
    await reportFuses(plan.installer)
  }
}
