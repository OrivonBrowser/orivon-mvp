/**
 * Signs the macOS app as electron-builder does, with two differences. The Bare runtime program is signed with
 * `build/entitlements.bare.mac.plist`, and everything else with the entitlements electron-builder already gave it.
 * And since signing rewrites that program, so that the size and hash of the npm pin no longer describe it: the file
 * is checked against the pin before it is signed, and `signed.json`, written beside it once it is signed and before
 * the app bundle is, records what it became. The app's own signature seals that record, which the packaged app
 * checks the program against (src/main/bare/runtime-pin.ts).
 * electron-builder gives every file inside the app one inherited entitlements file, and the Bare runtime must not
 * share it: it alone needs library validation off, to load the native add-ons of a Pear desktop app's worker.
 * `electron-builder.yml` names this file under `mac.sign`, which electron-builder calls in place of its own signing
 * with the options it would have used; `signAsync` is the call it makes itself.
 */
import { signAsync } from '@electron/osx-sign'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PIN_FILE = new URL('../../resources/bare-runtime/bare-runtime.json', import.meta.url)
const SIGNED_FILE = 'signed.json'
const BARE_ENTITLEMENTS = fileURLToPath(new URL('../../build/entitlements.bare.mac.plist', import.meta.url))
const BARE_RUNTIME = /\/Contents\/Resources\/bare-runtime\/[a-z0-9]+-[a-z0-9]+\/bare$/
const ATTEMPTS = 4
const WAIT_MS = 5000

/** `optionsForFile`, answering the Bare runtime's own entitlements for its program and what it answered before for any other file. */
export function withBareEntitlements(optionsForFile) {
  return (filePath) => ({ ...optionsForFile?.(filePath), ...(BARE_RUNTIME.test(filePath) ? { entitlements: BARE_ENTITLEMENTS } : {}) })
}

/** The Bare runtime programs inside `app`, each with its `<platform>-<arch>` folder. */
function bareProgramsIn(app) {
  const base = join(app, 'Contents', 'Resources', 'bare-runtime')
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'bare')))
    .map((entry) => ({ target: entry.name, folder: join(base, entry.name), path: join(base, entry.name, 'bare') }))
}

const measure = (path) => {
  const bytes = readFileSync(path)
  return { bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
}

/** What is done to the Bare runtime of an app around its signing. */
export function bareRuntimeRecord(pin = JSON.parse(readFileSync(PIN_FILE, 'utf8'))) {
  return {
    /** Fails the build unless `app` holds the program the npm pin names, untouched. */
    check(app) {
      const found = bareProgramsIn(app)
      if (found.length === 0) throw new Error(`${app} holds no Bare runtime program; the package needs it (scripts/build/fetch-bare-runtime.mjs)`)
      for (const { target, path } of found) {
        const pinned = pin.targets.find((entry) => `${entry.platform}-${entry.arch}` === target)
        const actual = measure(path)
        if (pinned === undefined || actual.bytes !== pinned.bytes || actual.sha256 !== pinned.sha256) {
          throw new Error(`${path} is not the Bare runtime the pin names for ${target} (${actual.bytes} bytes, sha256 ${actual.sha256}); it is not signed`)
        }
      }
    },
    /** Writes `signed.json` beside each program, from the file as signing left it. */
    record(app) {
      for (const { folder, path } of bareProgramsIn(app)) writeFileSync(join(folder, SIGNED_FILE), `${JSON.stringify(measure(path))}\n`)
    }
  }
}

/**
 * A signing function that calls `sign` with the options electron-builder built, the Bare runtime's entitlements added,
 * and tries again after a failure as electron-builder does (Apple's timestamp server fails now and then).
 * `@electron/osx-sign` signs the deepest files first and asks `optionsForFile` for each file just before signing it,
 * so the app bundle's own question comes after the program is signed and before the bundle is sealed.
 */
export function signWith(sign, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), runtime = bareRuntimeRecord()) {
  return async (options) => {
    // Once, outside the retries: a second attempt finds the program already signed.
    runtime.check(options.app)
    const entitled = withBareEntitlements(options.optionsForFile)
    const optionsForFile = (filePath) => {
      if (resolve(filePath) === resolve(options.app)) runtime.record(options.app)
      return entitled(filePath)
    }
    const given = { ...options, optionsForFile }
    for (let attempt = 1; ; attempt++) {
      try {
        return await sign(given)
      } catch (error) {
        if (attempt === ATTEMPTS) throw error
        await wait(WAIT_MS * attempt)
      }
    }
  }
}

/**
 * electron-builder's `afterSign`. When no certificate is found it skips signing without calling the signing function
 * above and reports success, so a build that was asked to be signed (`forceCodeSigning`) is refused here instead.
 */
export async function afterSign({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin' || packager.forceCodeSigning !== true) return
  const app = join(appOutDir, `${packager.appInfo.productFilename}.app`)
  const programs = bareProgramsIn(app)
  if (programs.length === 0 || programs.some(({ folder }) => !existsSync(join(folder, SIGNED_FILE)))) {
    throw new Error(`${app} was asked to be signed and was not: no signing identity was found. Set CSC_LINK (or a Developer ID in the keychain), or use npm run package:mac for an ad hoc build`)
  }
}

export default signWith(signAsync)
