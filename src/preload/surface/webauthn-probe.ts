// Dev-only passkey probe: in a tab launched with ORIVON_DEV_WEBAUTHN_PROBE=1, answers the page's
// navigator.credentials.create and get ({ publicKey }) and PublicKeyCredential's two availability checks from the software
// authenticator in main (src/main/dev/webauthn-probe-authenticator.ts) instead of the engine's. Compiled out unless
// ORIVON_ENABLE_DEV_GRANT=1 was set at build time. The family of calls it replaces is what an Account-backed passkey would answer.

import { contextBridge, ipcRenderer } from 'electron'
import { WEBAUTHN_PROBE_CHANNEL } from '../../main/channels.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** One call to main: `kind` is create, get or cancel, `payload` the request as JSON; the answer is JSON too, so only strings cross the bridge. */
export type WebauthnProbeBridge = (kind: string, requestId: string, payload: string) => Promise<string>

/**
 * Runs IN THE MAIN WORLD, serialised by `contextBridge.executeInMainWorld`: every free identifier resolves in a plain browser
 * realm, nothing from this module's closure. `target` is the real `window`, overridable so a test never mutates the shared one.
 */
export function installWebauthnProbeShim (bridge: WebauthnProbeBridge, target: Window & typeof globalThis = window): void {
  'strict in the page'
  const container = target.CredentialsContainer?.prototype
  const credentialType = target.PublicKeyCredential
  if (container === undefined || credentialType === undefined) return
  const originalCreate = container.create
  const originalGet = container.get

  const encode = (source: BufferSource): string => {
    const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] as number)
    return target.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  const decode = (text: string): ArrayBuffer => {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
    const binary = target.atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes.buffer
  }
  const descriptors = (list: readonly PublicKeyCredentialDescriptor[] | undefined): unknown =>
    (list ?? []).map((entry) => ({ type: entry.type, id: encode(entry.id), transports: entry.transports }))
  const define = (object: object, fields: Record<string, unknown>, enumerable: boolean): void => {
    const descriptors: PropertyDescriptorMap = {}
    for (const name of Object.keys(fields)) descriptors[name] = { value: fields[name], writable: true, configurable: true, enumerable }
    Object.defineProperties(object, descriptors)
  }
  const refusal = (name: string, message: string): Error => new target.DOMException(message, name)

  const attestationResponse = (value: Record<string, string>): AuthenticatorAttestationResponse => {
    const response = Object.create(target.AuthenticatorAttestationResponse.prototype) as AuthenticatorAttestationResponse
    define(response, { clientDataJSON: decode(value['clientDataJSON'] as string), attestationObject: decode(value['attestationObject'] as string) }, true)
    define(response, {
      getTransports: () => (value['transports'] as unknown as string[]).slice(),
      getAuthenticatorData: () => decode(value['authenticatorData'] as string),
      getPublicKey: () => decode(value['publicKey'] as string),
      getPublicKeyAlgorithm: () => Number(value['publicKeyAlgorithm']),
      toJSON: () => ({
        clientDataJSON: value['clientDataJSON'], attestationObject: value['attestationObject'], transports: value['transports'],
        authenticatorData: value['authenticatorData'], publicKey: value['publicKey'], publicKeyAlgorithm: value['publicKeyAlgorithm']
      })
    }, false)
    return response
  }
  const assertionResponse = (value: Record<string, string>): AuthenticatorAssertionResponse => {
    const response = Object.create(target.AuthenticatorAssertionResponse.prototype) as AuthenticatorAssertionResponse
    define(response, {
      clientDataJSON: decode(value['clientDataJSON'] as string),
      authenticatorData: decode(value['authenticatorData'] as string),
      signature: decode(value['signature'] as string),
      userHandle: decode(value['userHandle'] as string)
    }, true)
    define(response, {
      toJSON: () => ({ clientDataJSON: value['clientDataJSON'], authenticatorData: value['authenticatorData'], signature: value['signature'], userHandle: value['userHandle'] })
    }, false)
    return response
  }
  const credentialFrom = (kind: string, value: Record<string, string>): PublicKeyCredential => {
    const credential = Object.create(credentialType.prototype) as PublicKeyCredential
    const response = kind === 'create' ? attestationResponse(value) : assertionResponse(value)
    define(credential, { id: value['id'], rawId: decode(value['id'] as string), type: 'public-key', authenticatorAttachment: 'platform', response }, true)
    define(credential, {
      getClientExtensionResults: () => ({}),
      toJSON: () => ({ id: value['id'], rawId: value['id'], type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {}, response: (response as unknown as { toJSON: () => unknown }).toJSON() })
    }, false)
    return credential
  }

  const ask = (kind: 'create' | 'get', publicKey: Record<string, unknown>, mediation: string | undefined, signal: AbortSignal | null | undefined): Promise<PublicKeyCredential> => {
    if (signal?.aborted === true) return Promise.reject(signal.reason)
    const requestId = target.crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        bridge('cancel', requestId, '').catch(() => undefined)
        reject(signal?.reason ?? refusal('AbortError', 'The operation was aborted.'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      bridge(kind, requestId, JSON.stringify({ mediation, publicKey })).then((text) => {
        signal?.removeEventListener('abort', onAbort)
        const answer = JSON.parse(text) as { ok: boolean, name: string, message: string, value: Record<string, string> }
        if (answer.ok) resolve(credentialFrom(kind, answer.value))
        else reject(refusal(answer.name, answer.message))
      }, () => { reject(refusal('NotAllowedError', 'The probe authenticator did not answer.')) })
    })
  }

  Object.defineProperty(container, 'create', {
    value: async function create (this: CredentialsContainer, options?: CredentialCreationOptions): Promise<Credential | null> {
      const publicKey = options?.publicKey
      if (publicKey === undefined) return await (Reflect.apply(originalCreate, this, [options]) as Promise<Credential | null>)
      return await ask('create', {
        challenge: encode(publicKey.challenge), rp: publicKey.rp, user: { id: encode(publicKey.user.id), name: publicKey.user.name, displayName: publicKey.user.displayName },
        pubKeyCredParams: publicKey.pubKeyCredParams, excludeCredentials: descriptors(publicKey.excludeCredentials),
        authenticatorSelection: publicKey.authenticatorSelection, attestation: publicKey.attestation
      }, undefined, options?.signal)
    },
    writable: true, configurable: true, enumerable: true
  })
  Object.defineProperty(container, 'get', {
    value: async function get (this: CredentialsContainer, options?: CredentialRequestOptions): Promise<Credential | null> {
      const publicKey = options?.publicKey
      if (publicKey === undefined) return await (Reflect.apply(originalGet, this, [options]) as Promise<Credential | null>)
      return await ask('get', {
        challenge: encode(publicKey.challenge), rpId: publicKey.rpId, allowCredentials: descriptors(publicKey.allowCredentials), userVerification: publicKey.userVerification
      }, options?.mediation, options?.signal)
    },
    writable: true, configurable: true, enumerable: true
  })
  Object.defineProperty(target, Symbol.for('__orivonDevWebauthnShim'), { value: true, writable: true, configurable: true, enumerable: false })
  const answerTrue = (): Promise<boolean> => Promise.resolve(true)
  Object.defineProperty(credentialType, 'isUserVerifyingPlatformAuthenticatorAvailable', { value: answerTrue, writable: true, configurable: true, enumerable: true })
  Object.defineProperty(credentialType, 'isConditionalMediationAvailable', { value: answerTrue, writable: true, configurable: true, enumerable: true })
  const originalCapabilities = (credentialType as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities
  if (typeof originalCapabilities === 'function') {
    Object.defineProperty(credentialType, 'getClientCapabilities', {
      value: async function getClientCapabilities (this: unknown): Promise<Record<string, boolean>> {
        return { ...(await Reflect.apply(originalCapabilities, this, []) as Record<string, boolean>), conditionalGet: true, passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: true }
      },
      writable: true, configurable: true, enumerable: true
    })
  }
}

/** Fail-open like every other main-world installer: without `executeInMainWorld` the page keeps the engine's own WebAuthn. */
export function installWebauthnProbe (): void {
  if (!SEAM_ENABLED || process.env['ORIVON_DEV_WEBAUTHN_PROBE'] !== '1') return
  const bridge: WebauthnProbeBridge = async (kind, requestId, payload) => String(await ipcRenderer.invoke(WEBAUTHN_PROBE_CHANNEL, { kind, requestId, payload }))
  try {
    contextBridge.executeInMainWorld({ func: installWebauthnProbeShim, args: [bridge] })
  } catch (error) {
    console.error('[orivon] the passkey probe was not installed', error)
  }
}
