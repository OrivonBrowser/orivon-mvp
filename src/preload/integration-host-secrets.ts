// The isolated-world half of `orivonIntegration.secrets` in the host of a page-hosted integration. It speaks the control envelope of a page's
// `orivon.secrets` on the host's own channel, and the browser answers it for the integration that host runs for and for no other: the call names
// no principal, so none can be asked about but the host's own. The main world gets closures only (integration-host-secrets-world.ts). Every
// call rejects with a plain object carrying the code, which survives the bridge.
import { INTEGRATION_HOST_SECRETS_CHANNEL } from '../main/channels.js'
import { callOn, TIMEOUT_MS } from './surface/control-call.js'

/** The closures the main-world installer is handed. */
export interface HostSecretsBridge {
  readonly secretsAvailable: () => Promise<boolean>
  readonly secretsEncrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  readonly secretsDecrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
}

export function createHostSecretsBridge (): HostSecretsBridge {
  return {
    secretsAvailable: async () => await callOn<boolean>(INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.available', undefined, TIMEOUT_MS.secrets),
    secretsEncrypt: async (plaintext) => await callOn<Uint8Array>(INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.encrypt', { plaintext }, TIMEOUT_MS.secrets),
    secretsDecrypt: async (ciphertext) => await callOn<Uint8Array>(INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.decrypt', { ciphertext }, TIMEOUT_MS.secrets)
  }
}
