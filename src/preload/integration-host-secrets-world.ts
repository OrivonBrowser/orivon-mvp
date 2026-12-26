// The one function handed to `contextBridge.executeInMainWorld` that stands `orivonIntegration.secrets`. SERIALISED (Function.prototype.toString)
// and re-evaluated fresh in the main world, so every helper it needs is declared INSIDE its own body: no free variables, no imports. It leaves
// one thing on `target`, `orivon.integration-secrets`, which `installHostApi` takes as `orivonIntegration.secrets` in the same synchronous preload
// turn and removes, so no script of the page gets a turn while it is there. The bytes a call takes are checked here, in the world they came from,
// and again by the browser; a rejection is rebuilt as a real `Error` carrying the code, as a page's `orivon.secrets` rejects.
import type { HostSecretsBridge } from './integration-host-secrets.js'

export function installHostSecrets (bridge: HostSecretsBridge, target: object = typeof window === 'undefined' ? {} : window): void {
  'strict in the page'
  /** A real `Error` carrying the code, as the platform's own refusals are: the bridge copies an Error without its own properties. */
  function revived (code: string, message: string, platformCode?: string): Error {
    const error = new Error(message) as Error & { code: string, platformCode?: string }
    error.name = 'OrivonError'
    error.code = code
    if (platformCode !== undefined) error.platformCode = platformCode
    return error
  }
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      if (typeof error !== 'object' || error === null) throw revived('unavailable', 'the browser could not do this')
      const candidate = error as { message?: unknown, code?: unknown, platformCode?: unknown }
      throw revived(typeof candidate.code === 'string' ? candidate.code : 'unavailable', typeof candidate.message === 'string' ? candidate.message : 'the browser could not do this', typeof candidate.platformCode === 'string' ? candidate.platformCode : undefined)
    }
  }
  const secrets = Object.freeze({
    available: async (): Promise<boolean> => await callRevived(bridge.secretsAvailable()),
    encrypt: async (plaintext: unknown): Promise<Uint8Array> => {
      if (!(plaintext instanceof Uint8Array)) throw revived('invalid', 'orivon: secrets.encrypt takes a Uint8Array')
      return await callRevived(bridge.secretsEncrypt(plaintext))
    },
    decrypt: async (ciphertext: unknown): Promise<Uint8Array> => {
      if (!(ciphertext instanceof Uint8Array)) throw revived('invalid', 'orivon: secrets.decrypt takes a Uint8Array')
      return await callRevived(bridge.secretsDecrypt(ciphertext))
    }
  })
  Reflect.defineProperty(target, Symbol.for('orivon.integration-secrets'), { value: secrets, writable: false, configurable: true, enumerable: false })
}
