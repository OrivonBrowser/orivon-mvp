// The only module that touches window.orivon: everything else asks this one, so the page works unchanged in a browser that is
// not Orivon (it then says what it needs). ETHFS_0_1 is asked for with `orivon.use`, the read group when a page only looks and the
// write group when the person presses Upload; the browser asks the person, and a refusal is a null handle, not an exception.

export const CODE = 'ETHFS_0_1'

/**
 * @typedef {{ code: string, [name: string]: any }} Handle  the functions of the code: each takes the arguments the standard defines and answers a promise
 * @typedef {{ use: (code: string, options?: { groups?: readonly string[] }) => Promise<Handle | null> }} OrivonApi
 * @typedef {{ orivon?: unknown }} Scope
 */

/** The text for each code the capability API rejects with, in the words a person needs here. */
export const ERROR_TEXT = {
  denied: 'The request was refused: this page has not been allowed to use EthFS.',
  unavailable: 'Nothing can answer for EthFS now. Check that Orivon has an Ethereum node, in Settings.',
  timeout: 'Your Ethereum node did not answer in time.',
  limit: 'Too much at once. Wait a moment and try again.',
  invalid: 'EthFS refused the request.'
}

/** @param {unknown} error @returns {string} */
export function describeError (error) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  const message = error instanceof Error ? error.message : ''
  if ((code === 'invalid' || code === 'limit') && message !== '' && message !== 'the call failed') return message
  if (Object.hasOwn(ERROR_TEXT, code)) return ERROR_TEXT[/** @type {keyof typeof ERROR_TEXT} */ (code)]
  return message || 'Something went wrong, and Orivon gave no reason.'
}

/** @param {Scope} [scope] @returns {OrivonApi | null} */
export function api (scope = globalThis) {
  const candidate = scope.orivon
  if (typeof candidate !== 'object' || candidate === null || typeof (/** @type {any} */ (candidate)).use !== 'function') return null
  return /** @type {OrivonApi} */ (candidate)
}

/** @param {Scope} [scope] */
export function inOrivon (scope = globalThis) {
  return api(scope) !== null
}

/**
 * The page's way to EthFS. A handle is asked for once per level and kept; a refusal or a failure is not kept, so a later
 * press asks again. `write` asks for both groups, which is the one question the person answers before an upload.
 * @param {Scope} [scope]
 */
export function createEthfs (scope = globalThis) {
  /** @type {{ read: Promise<Handle | null> | null, write: Promise<Handle | null> | null }} */
  const held = { read: null, write: null }
  return {
    /** @param {{ write?: boolean }} [options] @returns {Promise<Handle | null>} null when the person said no or nothing answers */
    async handle ({ write = false } = {}) {
      const orivon = api(scope)
      if (orivon === null) return null
      const level = write ? 'write' : 'read'
      if (held.write !== null && !write) return await held.write
      if (held[level] === null) {
        const asked = orivon.use(CODE, { groups: write ? ['read', 'write'] : ['read'] })
        held[level] = asked
        asked.then((handle) => { if (handle === null && held[level] === asked) held[level] = null }, () => { if (held[level] === asked) held[level] = null })
      }
      return await /** @type {Promise<Handle | null>} */ (held[level])
    }
  }
}
