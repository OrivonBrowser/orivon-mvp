// The two halves of `orivonIntegration.secrets` in a host: the isolated world's bridge, which asks the browser on the host's own channel and names no
// principal, and the main world's installer, which checks the bytes it is given, rebuilds the browser's refusal as an `Error` with its code, and leaves
// the member where `installHostApi` takes it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_SECRETS_CHANNEL } from '../../main/channels.js'

const electron = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => electron.invoke(...args), on: vi.fn() } }))

const { createHostSecretsBridge } = await import('../integration-host-secrets.js')
const { installHostSecrets } = await import('../integration-host-secrets-world.js')
import type { HostSecretsBridge } from '../integration-host-secrets.js'

const KEY = Symbol.for('orivon.integration-secrets')
/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostSecrets.toString()})`)() as typeof installHostSecrets

interface Secrets {
  available: () => Promise<boolean>
  encrypt: (plaintext?: unknown) => Promise<Uint8Array>
  decrypt: (ciphertext?: unknown) => Promise<Uint8Array>
}

beforeEach(() => { electron.invoke.mockReset() })

describe('the host\'s end of orivonIntegration.secrets', () => {
  it('asks on the host\'s own channel, with the bytes and no principal, origin or id of a site', async () => {
    electron.invoke.mockResolvedValueOnce({ id: 'x', ok: true, result: true }).mockResolvedValueOnce({ id: 'x', ok: true, result: Uint8Array.from([5]) }).mockResolvedValueOnce({ id: 'x', ok: true, result: Uint8Array.from([6]) })
    const bridge = createHostSecretsBridge()
    expect(await bridge.secretsAvailable()).toBe(true)
    expect(await bridge.secretsEncrypt(Uint8Array.from([1]))).toEqual(Uint8Array.from([5]))
    expect(await bridge.secretsDecrypt(Uint8Array.from([2]))).toEqual(Uint8Array.from([6]))
    const sent = electron.invoke.mock.calls.map(([channel, envelope]) => [channel, (envelope as { method: string }).method, Object.keys((envelope as { payload?: object }).payload ?? {})])
    expect(sent).toEqual([
      [INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.available', []],
      [INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.encrypt', ['plaintext']],
      [INTEGRATION_HOST_SECRETS_CHANNEL, 'secrets.decrypt', ['ciphertext']]
    ])
  })

  it('rejects with the code the browser gave, as a plain object that survives the bridge', async () => {
    electron.invoke.mockResolvedValue({ id: 'x', ok: false, code: 'denied', message: 'secrets is not granted to this origin' })
    const rejection = await createHostSecretsBridge().secretsEncrypt(Uint8Array.from([1])).catch((error: unknown) => error)
    expect(rejection).toEqual({ name: 'OrivonError', message: 'secrets is not granted to this origin', code: 'denied' })
    expect(rejection).not.toBeInstanceOf(Error)
  })
})

describe('the main world\'s orivonIntegration.secrets', () => {
  function stand (bridge: Partial<HostSecretsBridge> = {}): { target: Record<symbol, unknown>, secrets: Secrets } {
    const target: Record<symbol, unknown> = {}
    serialised({ secretsAvailable: async () => true, secretsEncrypt: async (bytes) => bytes, secretsDecrypt: async (bytes) => bytes, ...bridge }, target)
    return { target, secrets: target[KEY] as Secrets }
  }

  it('leaves the member under the key installHostApi takes, frozen, and not on the window\'s own names', () => {
    const { target, secrets } = stand()
    expect(Object.keys(secrets).sort()).toEqual(['available', 'decrypt', 'encrypt'])
    expect(Object.isFrozen(secrets)).toBe(true)
    expect(Object.keys(target)).toEqual([])
  })

  it('hands the bytes on and takes bytes only: text, arrays and nothing are invalid before the browser is asked', async () => {
    const seen = vi.fn(async (bytes: Uint8Array) => bytes)
    const { secrets } = stand({ secretsEncrypt: seen, secretsDecrypt: seen })
    expect(await secrets.encrypt(Uint8Array.from([1, 2]))).toEqual(Uint8Array.from([1, 2]))
    for (const bad of ['text', [1, 2], undefined, null, new ArrayBuffer(2)]) {
      await expect(secrets.encrypt(bad)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })
      await expect(secrets.decrypt(bad)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })
    }
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('rebuilds the browser\'s refusal as an Error that carries its code, and any other failure as unavailable', async () => {
    const { secrets } = stand({
      secretsAvailable: async () => await Promise.reject({ code: 'limit', message: 'too many', platformCode: 'budget' }),
      secretsEncrypt: async () => await Promise.reject(new Error('plain')),
      secretsDecrypt: async () => await Promise.reject('text')
    })
    const limited = await secrets.available().catch((error: unknown) => error) as Error & { code: string, platformCode?: string }
    expect(limited).toBeInstanceOf(Error)
    expect(limited).toMatchObject({ name: 'OrivonError', code: 'limit', message: 'too many', platformCode: 'budget' })
    await expect(secrets.encrypt(Uint8Array.from([1]))).rejects.toMatchObject({ code: 'unavailable', message: 'plain' })
    await expect(secrets.decrypt(Uint8Array.from([1]))).rejects.toMatchObject({ code: 'unavailable' })
  })
})
