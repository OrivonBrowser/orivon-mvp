import { describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ executeInMainWorld: vi.fn(), invoke: vi.fn() }))
vi.mock('electron', () => ({ contextBridge: { executeInMainWorld: bridge.executeInMainWorld }, ipcRenderer: { invoke: bridge.invoke } }))

const { installWebauthnProbe, installWebauthnProbeShim } = await import('../webauthn-probe.js')
const { WebauthnProbeAuthenticator } = await import('../../../main/dev/webauthn-probe-authenticator.js')

const ORIGIN = 'https://rp.example'

/** The few members of a browser window the shim reads, with the engine's own answers it replaces. */
function fakeWindow (): Window & typeof globalThis {
  class CredentialsContainer {
    create (): Promise<string> { return Promise.resolve('engine-create') }
    get (): Promise<string> { return Promise.resolve('engine-get') }
  }
  class PublicKeyCredential {
    static isUserVerifyingPlatformAuthenticatorAvailable (): Promise<boolean> { return Promise.resolve(false) }
    static isConditionalMediationAvailable (): Promise<boolean> { return Promise.resolve(false) }
  }
  class AuthenticatorAttestationResponse {}
  class AuthenticatorAssertionResponse {}
  return { CredentialsContainer, PublicKeyCredential, AuthenticatorAttestationResponse, AuthenticatorAssertionResponse, DOMException, btoa, atob, crypto } as unknown as Window & typeof globalThis
}

function install (): { target: Window & typeof globalThis, container: CredentialsContainer, authenticator: InstanceType<typeof WebauthnProbeAuthenticator> } {
  const target = fakeWindow()
  const authenticator = new WebauthnProbeAuthenticator()
  installWebauthnProbeShim(async (kind, requestId, payload) => JSON.stringify(await authenticator.handle(ORIGIN, { kind: kind as 'create', requestId, payload })), target)
  return { target, container: new (target.CredentialsContainer as unknown as new () => CredentialsContainer)(), authenticator }
}

const creation = (): CredentialCreationOptions => ({
  publicKey: {
    challenge: new Uint8Array([1, 2, 3]), rp: { id: 'rp.example', name: 'RP' }, user: { id: new Uint8Array([9, 9]), name: 'alice', displayName: 'Alice' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }]
  }
})

describe('installWebauthnProbeShim', () => {
  it('answers create with a credential of the platform classes, whose id and raw id agree', async () => {
    const { target, container } = install()
    const credential = await container.create(creation()) as PublicKeyCredential
    const response = credential.response as AuthenticatorAttestationResponse

    expect(credential).toBeInstanceOf(target.PublicKeyCredential)
    expect(response).toBeInstanceOf(target.AuthenticatorAttestationResponse)
    expect(credential.type).toBe('public-key')
    expect(Buffer.from(credential.rawId).toString('base64url')).toBe(credential.id)
    expect(response.getTransports()).toEqual(['internal'])
    expect(response.getPublicKeyAlgorithm()).toBe(-7)
    expect(JSON.parse(Buffer.from(response.clientDataJSON).toString()).type).toBe('webauthn.create')
  })

  it('answers get with an assertion naming the user handle, and refuses a relying party id that is not the origin\'s', async () => {
    const { container } = install()
    await container.create(creation())

    const assertion = await container.get({ publicKey: { challenge: new Uint8Array([4]), rpId: 'rp.example' } }) as PublicKeyCredential
    const response = assertion.response as AuthenticatorAssertionResponse
    expect([...new Uint8Array(response.userHandle as ArrayBuffer)]).toEqual([9, 9])
    expect(response.signature.byteLength).toBeGreaterThan(60)

    await expect(container.get({ publicKey: { challenge: new Uint8Array([4]), rpId: 'other.example' } })).rejects.toMatchObject({ name: 'SecurityError' })
  })

  it('leaves a call without publicKey to the engine, and reports a platform authenticator with conditional mediation', async () => {
    const { target, container } = install()

    expect(await container.create({ password: {} } as unknown as CredentialCreationOptions)).toBe('engine-create')
    expect(await container.get({} as CredentialRequestOptions)).toBe('engine-get')
    expect(await target.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()).toBe(true)
    expect(await target.PublicKeyCredential.isConditionalMediationAvailable()).toBe(true)
    expect(Reflect.get(target, Symbol.for('__orivonDevWebauthnShim'))).toBe(true)
  })

  it('rejects, not throws, on a request that is malformed', async () => {
    const { container } = install()

    await expect(container.create({ publicKey: {} } as never)).rejects.toThrow()
    await expect(container.get({ publicKey: {} } as never)).rejects.toThrow()
  })

  it('rejects with the signal\'s reason when the page has already aborted', async () => {
    const { container } = install()
    const controller = new AbortController()
    controller.abort()

    await expect(container.create({ ...creation(), signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('installWebauthnProbe', () => {
  it('does nothing in a build or launch that did not turn the probe on', () => {
    installWebauthnProbe()

    expect(bridge.executeInMainWorld).not.toHaveBeenCalled()
  })
})
