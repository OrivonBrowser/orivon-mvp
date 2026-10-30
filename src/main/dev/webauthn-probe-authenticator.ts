// A software WebAuthn authenticator for the dev-only passkey probe: it holds P-256 keys in memory and answers a page's
// navigator.credentials.create and get with attestation 'none', the rpIdHash of the origin Chromium reports, UP and UV set,
// and a counter that rises. Pure Node (crypto), so a unit test drives it without Electron. The wiring that reaches it from a
// tab is ./webauthn-probe-install.ts, compiled out of an ordinary build.

import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { getDomain } from 'tldts'
import { isLocalhostName } from '../../broker/policy/origin.js'

export type ProbeKind = 'create' | 'get' | 'cancel'
export interface ProbeRequest { readonly kind: ProbeKind, readonly requestId: string, readonly payload: string }
export type ProbeAnswer =
  | { readonly ok: true, readonly value: Readonly<Record<string, unknown>> }
  | { readonly ok: false, readonly name: string, readonly message: string }

/** Bounds the page-chosen JSON the authenticator parses. */
const MAX_PAYLOAD_CHARS = 65_536
const MAX_REQUEST_ID_CHARS = 64
const ES256 = -7
const FLAG_UP = 0x01
const FLAG_UV = 0x04
const FLAG_AT = 0x40
/** The URL parser writes every IPv4 spelling as four dotted numbers and brackets every IPv6 address. */
const ADDRESS_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[.*\])$/

class ProbeError extends Error {
  constructor (readonly domName: string, message: string) {
    super(message)
  }
}

interface StoredCredential {
  readonly id: Buffer
  readonly rpId: string
  readonly userHandle: Buffer
  readonly userName: string
  readonly key: KeyObject
  signCount: number
}

interface PendingConditional {
  readonly scope: string
  readonly rpId: string
  readonly origin: string
  readonly publicKey: GetOptions
  readonly settle: (answer: ProbeAnswer) => void
}

interface Descriptor { readonly id: string }
interface CreateOptions {
  readonly challenge: string
  readonly rp?: { readonly id?: string }
  readonly user: { readonly id: string, readonly name?: string }
  readonly pubKeyCredParams?: ReadonlyArray<{ readonly alg: number }>
  readonly excludeCredentials?: readonly Descriptor[]
}
interface GetOptions {
  readonly challenge: string
  readonly rpId?: string
  readonly allowCredentials?: readonly Descriptor[]
}

export function readProbeRequest (message: unknown): ProbeRequest | null {
  if (typeof message !== 'object' || message === null) return null
  const { kind, requestId, payload } = message as Record<string, unknown>
  if (kind !== 'create' && kind !== 'get' && kind !== 'cancel') return null
  if (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > MAX_REQUEST_ID_CHARS) return null
  if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD_CHARS) return null
  return { kind, requestId, payload }
}

/** The relying party id a request names, or the origin's host, after the checks Chromium makes: a secure context, a domain and not an address, and a suffix of the host that is the registrable domain or below it, never a public suffix. */
export function resolveRpId (origin: string, requested: unknown): string {
  let url: URL
  try { url = new URL(origin) } catch { throw new ProbeError('SecurityError', 'The origin is opaque.') }
  const host = url.hostname
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLocalhostName(host))
  if (!secure) throw new ProbeError('SecurityError', 'WebAuthn needs a secure context.')
  if (ADDRESS_HOST.test(host)) throw new ProbeError('SecurityError', 'The relying party id cannot be an address.')
  if (requested === undefined) return host
  if (typeof requested !== 'string') throw new ProbeError('TypeError', 'The relying party id is not a string.')
  const rpId = requested.toLowerCase()
  if (rpId === '' || (host !== rpId && !host.endsWith(`.${rpId}`))) {
    throw new ProbeError('SecurityError', 'The relying party id is not a registrable suffix of the origin.')
  }
  if (rpId !== host) {
    const site = getDomain(host, { allowPrivateDomains: true })
    if (site === null || (rpId !== site && !rpId.endsWith(`.${site}`))) {
      throw new ProbeError('SecurityError', 'The relying party id is a public suffix.')
    }
  }
  return rpId
}

const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest()

function uint16 (value: number): Buffer {
  const out = Buffer.alloc(2)
  out.writeUInt16BE(value)
  return out
}

function uint32 (value: number): Buffer {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(value)
  return out
}

type Cbor = number | string | Buffer | ReadonlyMap<number | string, Cbor>

function head (major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length])
  if (length < 256) return Buffer.from([(major << 5) | 24, length])
  return Buffer.concat([Buffer.from([(major << 5) | 25]), uint16(length)])
}

/** The CBOR a WebAuthn attestation object and COSE key need: small integers, byte and text strings, and maps, in the order given. */
export function encodeCbor (value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value])
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [encodeCbor(k), encodeCbor(v)])])
}

const B64URL = /^[A-Za-z0-9_-]*$/

function bytesOf (text: unknown, what: string): Buffer {
  if (typeof text !== 'string' || !B64URL.test(text)) throw new ProbeError('TypeError', `${what} is not base64url.`)
  return Buffer.from(text, 'base64url')
}

function descriptorIds (list: readonly Descriptor[] | undefined): Buffer[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) throw new ProbeError('TypeError', 'A credential list is not a list.')
  return list.map((entry) => bytesOf(entry?.id, 'A credential id'))
}

function parse (payload: string): { mediation: unknown, publicKey: Record<string, unknown> } {
  let parsed: unknown
  try { parsed = JSON.parse(payload) } catch { throw new ProbeError('TypeError', 'The request is not JSON.') }
  const publicKey = (parsed as { publicKey?: unknown } | null)?.publicKey
  if (typeof publicKey !== 'object' || publicKey === null) throw new ProbeError('TypeError', 'The request has no publicKey.')
  return { mediation: (parsed as { mediation?: unknown }).mediation, publicKey: publicKey as Record<string, unknown> }
}

export class WebauthnProbeAuthenticator {
  private readonly credentials: StoredCredential[] = []
  private readonly pending = new Map<string, PendingConditional>()

  /** Never rejects: a refusal is an answer the page turns into a DOMException of that name. `scope` names the tab the request came from, so a conditional request belongs to it alone. */
  async handle (origin: string, request: ProbeRequest, scope = ''): Promise<ProbeAnswer> {
    try {
      if (request.kind === 'cancel') return this.cancel(`${scope}:${request.requestId}`)
      const { mediation, publicKey } = parse(request.payload)
      if (request.kind === 'create') return { ok: true, value: this.create(origin, publicKey as unknown as CreateOptions) }
      const options = publicKey as unknown as GetOptions
      if (mediation === 'conditional') return await this.conditional(origin, scope, request.requestId, options)
      return { ok: true, value: this.assert(origin, options, this.candidates(resolveRpId(origin, options.rpId), options)) }
    } catch (error) {
      if (error instanceof ProbeError) return { ok: false, name: error.domName, message: error.message }
      return { ok: false, name: 'UnknownError', message: 'The probe authenticator failed.' }
    }
  }

  /** The person's pick from the autofill list: answers the oldest conditional request that has a passkey to offer. False when none waits or none has one. */
  choose (credentialId?: string): boolean {
    for (const [requestId, wait] of this.pending) {
      const offered = this.candidates(wait.rpId, wait.publicKey)
      const picked = credentialId === undefined ? offered.at(-1) : offered.find((entry) => entry.id.toString('base64url') === credentialId)
      if (picked === undefined) continue
      this.pending.delete(requestId)
      wait.settle({ ok: true, value: this.assert(wait.origin, wait.publicKey, offered, picked) })
      return true
    }
    return false
  }

  list (): ReadonlyArray<{ readonly id: string, readonly rpId: string, readonly userName: string, readonly signCount: number }> {
    return this.credentials.map((entry) => ({ id: entry.id.toString('base64url'), rpId: entry.rpId, userName: entry.userName, signCount: entry.signCount }))
  }

  pendingCount (): number { return this.pending.size }

  /** Ends every conditional request a tab holds, as when it navigates or closes. */
  dropScope (scope: string): void {
    for (const [key, wait] of [...this.pending]) {
      if (wait.scope !== scope) continue
      this.pending.delete(key)
      wait.settle({ ok: false, name: 'AbortError', message: 'The operation was aborted.' })
    }
  }

  private cancel (key: string): ProbeAnswer {
    this.pending.get(key)?.settle({ ok: false, name: 'AbortError', message: 'The operation was aborted.' })
    this.pending.delete(key)
    return { ok: true, value: {} }
  }

  private conditional (origin: string, scope: string, requestId: string, publicKey: GetOptions): Promise<ProbeAnswer> {
    const rpId = resolveRpId(origin, publicKey.rpId)
    const key = `${scope}:${requestId}`
    if (this.pending.has(key)) throw new ProbeError('InvalidStateError', 'A request with this id is already pending.')
    return new Promise((settle) => { this.pending.set(key, { scope, rpId, origin, publicKey, settle }) })
  }

  private candidates (rpId: string, options: GetOptions): StoredCredential[] {
    const allowed = descriptorIds(options.allowCredentials)
    return this.credentials.filter((entry) => entry.rpId === rpId && (allowed.length === 0 || allowed.some((id) => id.equals(entry.id))))
  }

  private create (origin: string, options: CreateOptions): Record<string, unknown> {
    const rpId = resolveRpId(origin, options.rp?.id)
    const listed = options.pubKeyCredParams ?? []
    if (listed.length > 0 && !listed.some((entry) => entry?.alg === ES256)) {
      throw new ProbeError('NotSupportedError', 'The probe authenticator signs ES256 only.')
    }
    const userHandle = bytesOf(options.user?.id, 'The user id')
    if (userHandle.length === 0 || userHandle.length > 64) throw new ProbeError('TypeError', 'The user id must be 1 to 64 bytes.')
    bytesOf(options.challenge, 'The challenge')
    const excluded = descriptorIds(options.excludeCredentials)
    if (this.credentials.some((entry) => entry.rpId === rpId && excluded.some((id) => id.equals(entry.id)))) {
      throw new ProbeError('InvalidStateError', 'A listed credential is already registered.')
    }
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const jwk = publicKey.export({ format: 'jwk' })
    const cose = encodeCbor(new Map<number, Cbor>([
      [1, 2], [3, ES256], [-1, 1],
      [-2, Buffer.from(jwk.x ?? '', 'base64url')], [-3, Buffer.from(jwk.y ?? '', 'base64url')]
    ]))
    const id = randomBytes(16)
    this.credentials.push({ id, rpId, userHandle, userName: String(options.user?.name ?? ''), key: privateKey, signCount: 0 })
    const authenticatorData = Buffer.concat([
      sha256(rpId), Buffer.from([FLAG_UP | FLAG_UV | FLAG_AT]), uint32(0),
      Buffer.alloc(16), uint16(id.length), id, cose
    ])
    const attestationObject = encodeCbor(new Map<string, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authenticatorData]]))
    return {
      id: id.toString('base64url'),
      clientDataJSON: this.clientData('webauthn.create', options.challenge, origin),
      attestationObject: attestationObject.toString('base64url'),
      authenticatorData: authenticatorData.toString('base64url'),
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
      publicKeyAlgorithm: ES256,
      transports: ['internal']
    }
  }

  private assert (origin: string, options: GetOptions, offered: readonly StoredCredential[], picked: StoredCredential | undefined = offered.at(-1)): Record<string, unknown> {
    if (picked === undefined) throw new ProbeError('NotAllowedError', 'No passkey is registered for this site.')
    picked.signCount += 1
    const authenticatorData = Buffer.concat([sha256(picked.rpId), Buffer.from([FLAG_UP | FLAG_UV]), uint32(picked.signCount)])
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, origin)
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha256(Buffer.from(clientDataJSON, 'base64url'))]), picked.key)
    return {
      id: picked.id.toString('base64url'),
      clientDataJSON,
      authenticatorData: authenticatorData.toString('base64url'),
      signature: signature.toString('base64url'),
      userHandle: picked.userHandle.toString('base64url'),
      candidates: offered.length
    }
  }

  private clientData (type: string, challenge: string, origin: string): string {
    bytesOf(challenge, 'The challenge')
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })).toString('base64url')
  }
}
