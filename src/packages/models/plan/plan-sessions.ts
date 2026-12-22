// The sign-in of each ChatGPT-plan connection: its tokens, kept sealed in its vault and nowhere else, handed to the provider as an access
// token that is current, renewed when it is about to expire, and revoked when the connection is removed. Refresh tokens rotate, so a renewal is
// one at a time for a connection: a caller that comes while one runs waits for it and uses its result, and a call that was refused renews only
// if no other renewal has replaced the token it was refused with. Plain TypeScript: the vault, the sign-in fetch and the clock are handed in.
import { failureError } from '../../../main/standards/model-providers/failure-kinds.js'
import type { LibraryFetch } from '../../../main/standards/model-providers/guarded-fetch.js'
import type { PlanVault } from './plan-vault.js'
import { discover, refreshTokens, revokeRefreshToken } from './plan-sign-in.js'
import type { Endpoints, PlanTokens } from './plan-sign-in.js'

/** What is kept for a connection: the tokens of a signed-in one, or only the client the service issued once the person is signed out. */
interface Kept {
  readonly v: 1
  readonly clientId: string
  readonly subject: string
  readonly tokens?: { readonly access: string, readonly refresh: string, readonly expiresAt: number, readonly scopes: readonly string[] }
}

const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

function recordOf (secret: string | undefined): Kept | undefined {
  if (secret === undefined) return undefined
  try {
    const raw = JSON.parse(secret) as Record<string, unknown> | null
    if (typeof raw !== 'object' || raw === null || raw['v'] !== 1 || !text(raw['clientId']) || !text(raw['subject'])) return undefined
    const kept = raw['tokens'] as Record<string, unknown> | undefined
    if (kept === undefined) return { v: 1, clientId: raw['clientId'], subject: raw['subject'] }
    const { access, refresh, expiresAt, scopes } = kept
    if (!text(access) || !text(refresh) || typeof expiresAt !== 'number' || !Array.isArray(scopes) || !scopes.every(text)) return undefined
    return { v: 1, clientId: raw['clientId'], subject: raw['subject'], tokens: { access, refresh, expiresAt, scopes: scopes as string[] } }
  } catch {
    return undefined
  }
}

const tokensOf = (record: Kept): PlanTokens | undefined => record.tokens === undefined ? undefined : { clientId: record.clientId, subject: record.subject, ...record.tokens }

const recordFor = (tokens: PlanTokens): Kept => ({ v: 1, clientId: tokens.clientId, subject: tokens.subject, tokens: { access: tokens.access, refresh: tokens.refresh, expiresAt: tokens.expiresAt, scopes: tokens.scopes } })

export interface PlanSessionDeps {
  readonly vault: PlanVault
  /** Reaches the sign-in service: the person's route, held to its origin. */
  readonly fetch: LibraryFetch
  readonly now: () => number
  /** The longest a revocation or a refresh is waited for. */
  readonly timeoutMs?: number
}

export interface PlanSessions {
  /** Keeps the tokens of a sign-in that just completed, for the connection. False when the vault could not keep them. */
  keep (connectionId: string, tokens: PlanTokens): Promise<boolean>
  /** An access token that is current. Throws the failure `auth` when the person is signed out and `connection` when the service could not be asked. */
  accessFor (connectionId: string): Promise<string>
  /** A new access token after the service refused `rejected`, unless a renewal has already replaced it. */
  renew (connectionId: string, rejected: string): Promise<string>
  /** The client the service issued, kept across a sign-out so the next sign-in is for the same one. */
  clientIdOf (connectionId: string): Promise<string | undefined>
  /** The account the connection is signed in as. */
  subjectOf (connectionId: string): Promise<string | undefined>
  /** Whether the connection has tokens that may still be used. */
  signedIn (connectionId: string): Promise<boolean>
  /** What is known now, without asking the vault: `unknown` until the record has been read once. */
  signInState (connectionId: string): 'signed-in' | 'signed-out' | 'unknown'
  /** Reads the records of these connections, so the state of each is known. */
  warm (connectionIds: readonly string[]): Promise<void>
  /** Revokes the refresh token at the service. True when there was none or the service accepted the revocation. */
  revoke (connectionId: string): Promise<boolean>
  /** Revokes the refresh token of a sign-in that no connection holds. */
  revokeTokens (tokens: Pick<PlanTokens, 'clientId' | 'refresh'>): Promise<boolean>
  /** Forgets what is held in memory for the connection. */
  forget (connectionId: string): void
}

const TIMEOUT_MS = 15_000

export function createPlanSessions (deps: PlanSessionDeps): PlanSessions {
  const { vault } = deps
  /** The latest record of each connection: a rotated refresh token must outlive a vault that could not write it. */
  const held = new Map<string, Kept>()
  /** The connections whose record was looked for and is not there or cannot be read. */
  const missing = new Set<string>()
  const renewing = new Map<string, Promise<PlanTokens>>()
  let endpoints: Promise<Endpoints> | undefined

  const signal = (): AbortSignal => AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS)

  async function load (id: string): Promise<Kept | undefined> {
    const memory = held.get(id)
    if (memory !== undefined) return memory
    const read = recordOf(await vault.get(id))
    if (read === undefined) missing.add(id)
    else held.set(id, read)
    return read
  }

  async function store (id: string, record: Kept): Promise<boolean> {
    held.set(id, record)
    missing.delete(id)
    try {
      const kept = await vault.put(id, JSON.stringify(record))
      if (!kept) console.error('[models] the ChatGPT sign-in could not be stored with the system keyring')
      return kept
    } catch {
      console.error('[models] the ChatGPT sign-in could not be stored with the system keyring')
      return false
    }
  }

  async function addresses (): Promise<Endpoints> {
    endpoints ??= (async () => {
      const found = await discover(deps.fetch, signal())
      if (found === undefined) throw failureError('connection')
      return found
    })().catch((error: unknown) => {
      endpoints = undefined
      throw error
    })
    return await endpoints
  }

  /** One renewal at a time for a connection: whoever comes while it runs gets its result. */
  async function renewTokens (id: string, stillCurrent: (tokens: PlanTokens) => boolean): Promise<PlanTokens> {
    const running = renewing.get(id)
    if (running !== undefined) return await running
    const run = (async (): Promise<PlanTokens> => {
      const record = await load(id)
      const tokens = record === undefined ? undefined : tokensOf(record)
      if (record === undefined || tokens === undefined) throw failureError('auth')
      if (stillCurrent(tokens)) return tokens
      const result = await refreshTokens(deps.fetch, await addresses(), tokens, deps.now(), signal())
      if (result.ok) {
        await store(id, recordFor(result.tokens))
        return result.tokens
      }
      if (result.failure === 'signed-out') {
        await store(id, { v: 1, clientId: record.clientId, subject: record.subject })
        throw failureError('auth')
      }
      throw failureError('connection')
    })().finally(() => { renewing.delete(id) })
    renewing.set(id, run)
    return await run
  }

  async function revokeTokens (tokens: Pick<PlanTokens, 'clientId' | 'refresh'>): Promise<boolean> {
    try {
      return await revokeRefreshToken(deps.fetch, await addresses(), tokens, signal())
    } catch {
      return false
    }
  }

  /** The margin before the expiry is already taken off `expiresAt`. */
  const fresh = (tokens: PlanTokens, now: number): boolean => tokens.expiresAt > now

  return {
    keep: async (id, tokens) => await store(id, recordFor(tokens)),
    async accessFor (id) {
      const running = renewing.get(id)
      if (running !== undefined) return (await running).access
      const record = await load(id)
      const tokens = record === undefined ? undefined : tokensOf(record)
      if (tokens === undefined) throw failureError('auth')
      if (fresh(tokens, deps.now())) return tokens.access
      return (await renewTokens(id, (current) => fresh(current, deps.now()))).access
    },
    async renew (id, rejected) {
      return (await renewTokens(id, (current) => current.access !== rejected)).access
    },
    clientIdOf: async (id) => (await load(id))?.clientId,
    subjectOf: async (id) => (await load(id))?.subject,
    signedIn: async (id) => {
      const record = await load(id)
      return record !== undefined && record.tokens !== undefined
    },
    signInState: (id) => {
      const record = held.get(id)
      if (record === undefined) return missing.has(id) ? 'signed-out' : 'unknown'
      return record.tokens === undefined ? 'signed-out' : 'signed-in'
    },
    warm: async (ids) => { await Promise.all(ids.map(async (id) => await load(id))) },
    async revoke (id) {
      // A renewal that began first has registered itself by the time this load returns: wait for it, then take the token it left.
      await load(id)
      await renewing.get(id)?.catch(() => undefined)
      const record = await load(id)
      const tokens = record === undefined ? undefined : tokensOf(record)
      return tokens === undefined ? true : await revokeTokens(tokens)
    },
    revokeTokens,
    forget: (id) => { held.delete(id); missing.delete(id) }
  }
}
