/**
 * Signs the macOS app as electron-builder does, with one difference: the Bare runtime program is signed with
 * `build/entitlements.bare.mac.plist`, and everything else with the entitlements electron-builder already gave it.
 * electron-builder gives every file inside the app one inherited entitlements file, and the Bare runtime must not
 * share it: it alone needs library validation off, to load the native add-ons of a Pear desktop app's worker.
 * `electron-builder.yml` names this file under `mac.sign`, which electron-builder calls in place of its own signing
 * with the options it would have used; `signAsync` is the call it makes itself.
 */
import { signAsync } from '@electron/osx-sign'
import { fileURLToPath } from 'node:url'

const BARE_ENTITLEMENTS = fileURLToPath(new URL('../../build/entitlements.bare.mac.plist', import.meta.url))
const BARE_RUNTIME = /\/Contents\/Resources\/bare-runtime\/[a-z0-9]+-[a-z0-9]+\/bare$/
const ATTEMPTS = 4
const WAIT_MS = 5000

/** `optionsForFile`, answering the Bare runtime's own entitlements for its program and what it answered before for any other file. */
export function withBareEntitlements(optionsForFile) {
  return (filePath) => ({ ...optionsForFile?.(filePath), ...(BARE_RUNTIME.test(filePath) ? { entitlements: BARE_ENTITLEMENTS } : {}) })
}

/**
 * A signing function that calls `sign` with the options electron-builder built, the Bare runtime's entitlements added,
 * and tries again after a failure as electron-builder does (Apple's timestamp server fails now and then).
 */
export function signWith(sign, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  return async (options) => {
    const given = { ...options, optionsForFile: withBareEntitlements(options.optionsForFile) }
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

export default signWith(signAsync)
