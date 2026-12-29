// The identity this browser gives the ChatGPT sign-in as the program asking: a JWK thumbprint URI (RFC 9278) of a key the browser makes once and
// keeps sealed in its vault. The service does not check that the browser holds the private half and the identity is no credential, so the key
// is only a stable, unguessable seed; it is kept like a secret all the same.
import type { PlanVault } from './plan-vault.js'
import { b64url, sha256 } from './plan-encoding.js'

/** The vault entry of the key. A connection's id never has this form. */
export const HOST_KEY_ID = 'chatgpt-plan-host'
const URI_PREFIX = 'urn:ietf:params:oauth:jwk-thumbprint:sha-256:'

/** The members that make a key's thumbprint, by key type, in the order the thumbprint's canonical form writes them (RFC 7638 section 3.2). */
const REQUIRED: Readonly<Record<string, readonly string[]>> = { EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'], RSA: ['e', 'kty', 'n'] }

/** The thumbprint URI of a public key; undefined for a key type or a key with a member missing. */
export async function jwkThumbprintUri (jwk: JsonWebKey): Promise<string | undefined> {
  const members = REQUIRED[String(jwk.kty)]
  if (members === undefined) return undefined
  const entries: string[] = []
  for (const member of members) {
    const value = (jwk as Record<string, unknown>)[member]
    if (typeof value !== 'string' || value === '') return undefined
    entries.push(`${JSON.stringify(member)}:${JSON.stringify(value)}`)
  }
  return `${URI_PREFIX}${b64url(await sha256(`{${entries.join(',')}}`))}`
}

function parsed (secret: string | undefined): JsonWebKey | undefined {
  if (secret === undefined) return undefined
  try {
    const key: unknown = JSON.parse(secret)
    return typeof key === 'object' && key !== null && !Array.isArray(key) && typeof (key as JsonWebKey).d === 'string' ? key as JsonWebKey : undefined
  } catch {
    return undefined
  }
}

/** The host id of this browser, made from a new key the first time and read from the vault afterwards. */
export interface HostIdentity {
  hostId (): Promise<string>
}

export function createHostIdentity (vault: PlanVault): HostIdentity {
  let pending: Promise<string> | undefined
  async function make (): Promise<string> {
    const kept = parsed(await vault.get(HOST_KEY_ID))
    const known = kept === undefined ? undefined : await jwkThumbprintUri(kept)
    if (known !== undefined) return known
    const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const jwk = await crypto.subtle.exportKey('jwk', privateKey)
    const uri = await jwkThumbprintUri(jwk)
    if (uri === undefined) throw new Error('the host key has no thumbprint')
    // A vault that cannot keep it still gives this run one identity; the next run makes another.
    await vault.put(HOST_KEY_ID, JSON.stringify(jwk)).catch(() => false)
    return uri
  }
  return {
    hostId: async () => {
      pending ??= make().catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return await pending
    }
  }
}
