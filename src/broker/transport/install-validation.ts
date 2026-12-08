// The shape of a page's `integrations.install` message, checked before anything is fetched or shown. It reads shapes and sizes only: whether the
// address is an immutable one and whether the hash is the files' own is main's to say (src/main/page-install/).

import type { InstallRequest } from '../../contracts/index.js'

/** `integrations.install`: the request, and nothing else. */
export interface InstallParams { readonly request: InstallRequest }

/** An `ipfs://` or `bzz://` address is far shorter; a page that sends more is not asking for a package. */
const MAX_ADDRESS = 300
const MAX_HASH = 80
const MAX_PACKAGE = 253

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown, max: number, optional = false): boolean => value === undefined ? optional : typeof value === 'string' && value.length <= max

export function isInstallParams (payload: unknown): payload is InstallParams {
  if (!isRecord(payload) || Reflect.ownKeys(payload).some((key) => key !== 'request')) return false
  const request = payload['request']
  if (!isRecord(request) || Reflect.ownKeys(request).some((key) => key !== 'address' && key !== 'sha256' && key !== 'package')) return false
  return text(request['address'], MAX_ADDRESS) && text(request['sha256'], MAX_HASH) && text(request['package'], MAX_PACKAGE, true)
}
