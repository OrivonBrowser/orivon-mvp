// The one pinning service the person has chosen: its API address, the optional address of its gateway and the token, kept as a single record in the
// credential vault so the token can never be sent to an address it was not checked against. The record is read for each use and handed to the
// request that needs it; the view the settings page gets names the host and says whether the connection outlives this run, and never the token.

import { maskEndpoint } from '../../../../protocols/verifier-host/light-client/endpoint-mask.js'
import { checkBaseUrl } from '../../../../main/standards/model-providers/connection.js'
import type { CredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'

const VAULT_ID = 'ipfs-pinning'
const RECORD_VERSION = 1
/** A token is one run of visible ASCII: it goes into a header unchanged. Pinata's is about 900 characters. */
const TOKEN = /^[\x21-\x7e]{8,4096}$/u

export interface PinningSettings {
  /** The API address without a trailing slash. */
  readonly url: string
  /** Whether it is a server of this computer or a home network, reached directly. */
  readonly local: boolean
  readonly gateway?: string | undefined
  readonly token: string
}

export interface PinningView {
  readonly set: boolean
  readonly host?: string
  readonly gatewayHost?: string
  /** Whether the connection is still there after Orivon is closed: a system keyring is behind the vault. */
  readonly persistent: boolean
}

export type AddressCheck = { readonly ok: true, readonly url: string, readonly local: boolean } | { readonly ok: false, readonly reason: string }
export type GatewayCheck = { readonly ok: true, readonly url: string | undefined, readonly local?: boolean } | { readonly ok: false, readonly reason: string }

export const checkServiceAddress = (raw: string): AddressCheck => checkBaseUrl(raw.trim())

/** Whether an address already checked is a server of this computer or a home network, which is reached directly and at that address alone. */
export function isLocalAddress (url: string): boolean {
  const checked = checkBaseUrl(url)
  return checked.ok && checked.local
}

/** The gateway is optional: empty means none. */
export function checkGateway (raw: string): GatewayCheck {
  if (raw.trim() === '') return { ok: true, url: undefined }
  return checkBaseUrl(raw.trim())
}

export function checkToken (raw: string): { readonly ok: true, readonly token: string } | { readonly ok: false, readonly reason: string } {
  const token = raw.trim()
  return TOKEN.test(token) ? { ok: true, token } : { ok: false, reason: 'a token is 8 to 4096 visible characters with no space' }
}

const hostOf = (url: string): string => maskEndpoint(new URL(url).origin)

/** The record as it was written, or undefined when it is anything else: half of a record is never used. */
function parse (text: string): PinningSettings | undefined {
  let record: unknown
  try {
    record = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof record !== 'object' || record === null) return undefined
  const { v, url, gateway, token } = record as Record<string, unknown>
  if (v !== RECORD_VERSION || typeof url !== 'string' || typeof token !== 'string' || (gateway !== undefined && typeof gateway !== 'string')) return undefined
  const address = checkBaseUrl(url)
  const proper = checkToken(token)
  const gateAddress = gateway === undefined ? undefined : checkBaseUrl(gateway)
  if (!address.ok || address.url !== url || !proper.ok || proper.token !== token || (gateAddress !== undefined && (!gateAddress.ok || gateAddress.url !== gateway))) return undefined
  return { url, local: address.local, ...(gateway !== undefined && { gateway }), token }
}

export interface PinningConnection {
  get: () => Promise<PinningSettings | undefined>
  /** Keeps `settings` in place of what was there. False when it could not be kept. */
  put: (settings: PinningSettings) => Promise<boolean>
  /** Forgets the connection, in memory and on disk. Rejects when the file could not be updated, and it is then still kept. */
  forget: () => Promise<void>
  view: () => Promise<PinningView>
}

export function createPinningConnection ({ vault }: { readonly vault: CredentialVault }): PinningConnection {
  const get = async (): Promise<PinningSettings | undefined> => {
    const sealed = await vault.get(VAULT_ID)
    return sealed === undefined ? undefined : parse(sealed)
  }
  return {
    get,
    put: async (settings) => {
      const record = JSON.stringify({ v: RECORD_VERSION, url: settings.url, ...(settings.gateway !== undefined && { gateway: settings.gateway }), token: settings.token })
      return parse(record) !== undefined && await vault.put(VAULT_ID, record)
    },
    forget: async () => { await vault.remove(VAULT_ID) },
    view: async () => {
      const settings = await get()
      const persistent = await vault.persistent()
      return settings === undefined ? { set: false, persistent } : { set: true, host: hostOf(settings.url), ...(settings.gateway !== undefined && { gatewayHost: hostOf(settings.gateway) }), persistent }
    }
  }
}
