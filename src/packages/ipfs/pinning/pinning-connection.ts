// The one pinning service the person has chosen: its API address, the optional address of its gateway and the token, kept as a single record sealed with the
// integration's own `secrets` and stored as ciphertext in the page's storage, so the token can never be sent to an address it was not checked against and no other
// principal can open it. The record is read for each use and handed to the request that needs it; the view the GUI gets names the host and says whether the
// connection outlives this run, and never the token. Where no keyring seals it (a private window, a profile whose identity lives for the run only) it lives in
// memory for this run.

import { isLocalLiteral, maskEndpoint } from '../../../protocols/servers/endpoint-mask.js'

const RECORD_VERSION = 1
/** A token is one run of visible ASCII: it goes into a header unchanged. Pinata's is about 900 characters. */
const TOKEN = /^[\x21-\x7e]{8,4096}$/u

/** `orivon.secrets`, as far as this uses it. */
export interface SecretsApi {
  readonly available: () => Promise<boolean>
  readonly encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  readonly decrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
}

/** Where the ciphertext is kept between starts: base64 text. */
export interface CipherStore {
  readonly get: () => string | null
  readonly set: (value: string) => void
  readonly clear: () => void
}

export interface PinningSettings {
  /** The API address without a trailing slash. */
  readonly url: string
  readonly gateway?: string | undefined
  readonly token: string
}

export interface PinningView {
  readonly set: boolean
  readonly host?: string
  readonly gatewayHost?: string
  /** Whether the connection is still there after Orivon is closed: a keyring seals it. */
  readonly persistent: boolean
}

export type AddressCheck = { readonly ok: true, readonly url: string, readonly local: boolean } | { readonly ok: false, readonly reason: string }

/**
 * An address a request may be made to: https at a name or a public address, or http at a server of this computer or a home network (the browser asks the person at use for that one address), with no
 * name, password or query. A server on this computer or a home network over https is not one: the browser lends the page a plain connection to it and no TLS, and any other http address would send the token in the clear.
 */
export function checkServiceAddress (raw: string): AddressCheck {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return { ok: false, reason: 'that is not an address' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, reason: 'an address starts with https:// or http://' }
  if (parsed.username !== '' || parsed.password !== '') return { ok: false, reason: 'an address does not carry a name or password' }
  if (parsed.search !== '' || parsed.hash !== '') return { ok: false, reason: 'an address does not carry a query' }
  const local = isLocalLiteral(parsed.hostname)
  if (parsed.protocol === 'http:' && !local) return { ok: false, reason: 'only a server on this computer or a home network is reached without https' }
  if (parsed.protocol === 'https:' && local) return { ok: false, reason: 'a server on this computer or a home network is reached over http at its address' }
  return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`, local }
}

/** The gateway is optional: empty means none. */
export function checkGateway (raw: string): AddressCheck | { readonly ok: true, readonly url: undefined, readonly local?: undefined } {
  return raw.trim() === '' ? { ok: true, url: undefined } : checkServiceAddress(raw)
}

export function checkToken (raw: string): { readonly ok: true, readonly token: string } | { readonly ok: false, readonly reason: string } {
  const token = raw.trim()
  return TOKEN.test(token) ? { ok: true, token } : { ok: false, reason: 'a token is 8 to 4096 visible characters with no space' }
}

const hostOf = (url: string): string => maskEndpoint(new URL(url).origin)

const toBase64 = (bytes: Uint8Array): string => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text) }
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (character) => character.charCodeAt(0))

/** The record as it was written, or undefined when it is anything else: half of a record is never used. */
export function parseRecord (text: string): PinningSettings | undefined {
  let record: unknown
  try {
    record = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof record !== 'object' || record === null) return undefined
  const { v, url, gateway, token } = record as Record<string, unknown>
  if (v !== RECORD_VERSION || typeof url !== 'string' || typeof token !== 'string' || (gateway !== undefined && typeof gateway !== 'string')) return undefined
  const address = checkServiceAddress(url)
  const proper = checkToken(token)
  const gateAddress = gateway === undefined ? undefined : checkServiceAddress(gateway)
  if (!address.ok || address.url !== url || !proper.ok || proper.token !== token || (gateAddress !== undefined && (!gateAddress.ok || gateAddress.url !== gateway))) return undefined
  return { url, ...(gateway !== undefined && { gateway }), token }
}

const recordOf = (settings: PinningSettings): string => JSON.stringify({ v: RECORD_VERSION, url: settings.url, ...(settings.gateway !== undefined && { gateway: settings.gateway }), token: settings.token })

export interface PinningConnection {
  get: () => Promise<PinningSettings | undefined>
  /** Keeps `settings` in place of what was there. False when it could not be kept. */
  put: (settings: PinningSettings) => Promise<boolean>
  /** Takes in the record an earlier version kept in the browser's vault, as the browser lends it once (`parseRecord` reads it); false when it is not a record this build can use. */
  adopt: (text: string) => Promise<boolean>
  /** Forgets the connection, in memory and in storage. */
  forget: () => Promise<void>
  view: () => Promise<PinningView>
}

export function createPinningConnection ({ secrets, store }: { readonly secrets: SecretsApi | undefined, readonly store: CipherStore }): PinningConnection {
  /** What this run holds: the record, once opened or put, and whether a keyring seals it. */
  let held: { readonly settings: PinningSettings, readonly sealed: boolean } | undefined
  /** The first opening of the stored record, which every read and write waits for: one still being opened is no "none", and never replaces what was put meanwhile. */
  let opening: Promise<void> | undefined

  const keeps = async (): Promise<boolean> => secrets !== undefined && await secrets.available().catch(() => false)

  const load = async (): Promise<void> => {
    const ciphertext = store.get()
    if (ciphertext === null || secrets === undefined) return
    const settings = parseRecord(new TextDecoder().decode(await secrets.decrypt(fromBase64(ciphertext))))
    if (settings !== undefined) held = { settings, sealed: true }
  }
  // A ciphertext that cannot be opened (the person's seed changed) is no connection; it is tried again at the next read, and stays until a put or forget replaces it.
  const open = async (): Promise<void> => { await (opening ??= load().catch(() => { opening = undefined })) }

  const get = async (): Promise<PinningSettings | undefined> => {
    await open()
    return held?.settings
  }

  const put = async (settings: PinningSettings): Promise<boolean> => {
    const text = recordOf(settings)
    if (parseRecord(text) === undefined) return false
    await open()
    if (secrets !== undefined && await keeps()) {
      try {
        store.set(toBase64(await secrets.encrypt(new TextEncoder().encode(text))))
      } catch {
        return false
      }
      held = { settings, sealed: true }
    } else {
      store.clear()
      held = { settings, sealed: false }
    }
    opening = Promise.resolve()
    return true
  }

  return {
    get,
    put,
    adopt: async (text) => {
      const settings = parseRecord(text)
      return settings !== undefined && await put(settings)
    },
    forget: async () => {
      await open()
      store.clear()
      held = undefined
      opening = Promise.resolve()
    },
    view: async () => {
      const settings = await get()
      if (settings === undefined) return { set: false, persistent: await keeps() }
      return { set: true, host: hostOf(settings.url), ...(settings.gateway !== undefined && { gatewayHost: hostOf(settings.gateway) }), persistent: held?.sealed === true }
    }
  }
}
