// The saved-login store as the Account the wallet layers know: one Account, held on this computer, whose secrets are
// sealed by the system keyring. It has no key path and signs nothing; it answers the four operations of
// `PASSWORD_0_1` (list, reveal, save, remove) sent as `password-entry` requests, and refuses every other request.
// Pure over `PasswordVault`: no `electron` import.
import type { AccountDescriptor } from '../../contracts/index.js'
import { VAULT_ACCOUNT_NAME } from '../integrations/builtins/passwords.js'
import type { AccountProvider, AccountSummary, CipherResult, KeyResult, RemoveResult, SignRequest, SignResult } from '../../wallet/account.js'
import { isStorableOrigin, MAX_PASSWORD, MAX_USERNAME } from './passwords-file.js'
import type { PasswordVault } from './vault.js'

export const VAULT_ACCOUNT_ID = 'saved-passwords'
/** The capability and the request type of a vault Account: what makes an Account one the password code asks. */
export const PASSWORD_ENTRY = 'password-entry'
export const VAULT_SCHEME = 'os-keyring'

/** No key list: no coin's Crypto is ever served by it, and no derivation list is ever drawn from it. */
export const VAULT_DESCRIPTOR: AccountDescriptor = {
  algorithm: { mode: 'symmetric', scheme: VAULT_SCHEME, capabilities: [PASSWORD_ENTRY] },
  key: { keyList: [], held: 'here' },
  context: { maxPayloadSize: 16_384 }
}

/** Whether a descriptor is the kind that holds logins, whoever provides it. */
export const isVaultDescriptor = (descriptor: AccountDescriptor): boolean =>
  descriptor.algorithm.mode === 'symmetric' && descriptor.algorithm.capabilities.includes(PASSWORD_ENTRY)

const MAX_ID = 64
const MAX_LISTED = 256

/** What the password code asks of a vault Account. Reveal and list name the origin the page is at; the Account binds a login to it. */
export type EntryOperation =
  | { readonly op: 'list', readonly origin: string }
  | { readonly op: 'reveal', readonly origin: string, readonly id: string }
  | { readonly op: 'save', readonly origin: string, readonly username: string, readonly password: string }
  | { readonly op: 'remove', readonly id: string }

export interface ListedLogin { readonly id: string, readonly username: string, readonly used: number }
export interface RevealedLogin { readonly username: string, readonly password: string }

/** The answer of each operation, as the plain data the Account puts in `signature`. */
export interface EntryAnswers {
  readonly list: readonly ListedLogin[]
  readonly reveal: RevealedLogin | null
  readonly save: string | null
  readonly remove: boolean
}

const text = new TextEncoder()
const FIELDS: Readonly<Record<EntryOperation['op'], readonly string[]>> = {
  list: ['op', 'origin'], reveal: ['op', 'origin', 'id'], save: ['op', 'origin', 'username', 'password'], remove: ['op', 'id']
}

/** The request that carries `operation` to a vault Account whose descriptor names `scheme`. */
export function entryRequest (scheme: string, operation: EntryOperation): SignRequest {
  return { scheme, path: '', payloadType: PASSWORD_ENTRY, payload: text.encode(JSON.stringify(operation)), context: {} }
}

/** The operation a request carries, or null for anything that is not exactly one: an unknown operation, a field more or less, a value of the wrong kind or size. */
export function operationOf (payload: Uint8Array): EntryOperation | null {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const fields = value as Record<string, unknown>
  const op = fields['op']
  if (typeof op !== 'string' || !Object.hasOwn(FIELDS, op)) return null
  const wanted = FIELDS[op as EntryOperation['op']]
  if (Object.keys(fields).length !== wanted.length || !wanted.every((name) => typeof fields[name] === 'string')) return null
  const word = (name: string): string => fields[name] as string
  switch (op) {
    case 'list': return isStorableOrigin(word('origin')) ? { op, origin: word('origin') } : null
    case 'reveal': return isStorableOrigin(word('origin')) && word('id').length <= MAX_ID ? { op, origin: word('origin'), id: word('id') } : null
    case 'save': return isStorableOrigin(word('origin')) && word('username').length <= MAX_USERNAME && word('password').length <= MAX_PASSWORD
      ? { op, origin: word('origin'), username: word('username'), password: word('password') }
      : null
    default: return word('id').length <= MAX_ID ? { op: 'remove', id: word('id') } : null
  }
}

const answer = (value: unknown): SignResult => ({ ok: true, signature: text.encode(JSON.stringify(value)) })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const within = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max

function listedOf (value: unknown): ListedLogin | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 3) return undefined
  const { id, username, used } = value
  return within(id, MAX_ID) && id !== '' && within(username, MAX_USERNAME) && typeof used === 'number' && Number.isSafeInteger(used) && used >= 0 ? { id, username, used } : undefined
}

/**
 * What a vault Account answered to `operation`, read as strictly as it was asked: anything that is not exactly the
 * answer's shape is undefined, so a vault that is wrong or hostile adds nothing the caller would then trust. A list
 * keeps the entries that are well formed, at most 256.
 */
export function answerOf<K extends EntryOperation['op']> (op: K, signature: Uint8Array): EntryAnswers[K] | undefined {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(signature))
  } catch {
    return undefined
  }
  const result = ((): EntryAnswers[EntryOperation['op']] | undefined => {
    switch (op) {
      case 'list': return Array.isArray(value) ? value.slice(0, MAX_LISTED).flatMap((entry) => listedOf(entry) ?? []) : undefined
      case 'reveal':
        if (value === null) return null
        return isRecord(value) && Object.keys(value).length === 2 && within(value['username'], MAX_USERNAME) && within(value['password'], MAX_PASSWORD) && value['password'] !== ''
          ? { username: value['username'], password: value['password'] }
          : undefined
      case 'save': return value === null || (within(value, MAX_ID) && value !== '') ? value : undefined
      default: return typeof value === 'boolean' ? value : undefined
    }
  })()
  return result as EntryAnswers[K] | undefined
}

/** The vault Account over `vault`. */
export function createVaultAccount (vault: PasswordVault): AccountProvider {
  const summary = (): AccountSummary => ({
    id: VAULT_ACCOUNT_ID,
    providerOrigin: 'builtin',
    type: 'vault',
    label: VAULT_ACCOUNT_NAME,
    createdAt: 0,
    // It holds no recovery phrase to write down.
    backedUp: true,
    state: vault.state() === 'ready' ? 'ready' : 'locked'
  })

  async function run (operation: EntryOperation): Promise<SignResult> {
    switch (operation.op) {
      case 'list':
        return answer([...vault.list(operation.origin)]
          .sort((a, b) => b.used - a.used || b.created - a.created)
          .slice(0, MAX_LISTED)
          .map((login): ListedLogin => ({ id: login.id, username: login.username, used: Math.max(0, Math.floor(login.used)) })))
      case 'reveal': {
        // The login must belong to the origin named, whatever id was sent.
        const login = vault.list(operation.origin).find((candidate) => candidate.id === operation.id)
        const password = login === undefined ? undefined : await vault.reveal(login.id)
        if (login === undefined || password === undefined) return answer(null)
        vault.touch?.(login.id)
        return answer({ username: login.username, password } satisfies RevealedLogin)
      }
      case 'save':
        return answer((await vault.save({ origin: operation.origin, username: operation.username, password: operation.password }))?.id ?? null)
      case 'remove':
        return answer(await vault.remove(operation.id))
    }
  }

  return {
    accountTypes: async () => await Promise.resolve(['vault']),
    accountList: async () => await Promise.resolve([summary()]),
    getAccountDescriptor: async (accountId) => await Promise.resolve(accountId === VAULT_ACCOUNT_ID ? [VAULT_DESCRIPTOR] : []),
    accountGetKey: async (accountId): Promise<KeyResult> => await Promise.resolve({ ok: false, reason: accountId === VAULT_ACCOUNT_ID ? 'unsupported' : 'unknown-account' }),
    accountCipher: async (accountId): Promise<CipherResult> => await Promise.resolve({ ok: false, reason: accountId === VAULT_ACCOUNT_ID ? 'unsupported' : 'unknown-account' }),
    // Removing the vault would delete every saved login; they are removed one by one in Settings > Passwords.
    removeAccount: async (accountId): Promise<RemoveResult> => await Promise.resolve({ ok: false, reason: accountId === VAULT_ACCOUNT_ID ? 'not-removable' : 'unknown-account' }),
    accountOperate: async (accountId, request): Promise<SignResult> => {
      if (accountId !== VAULT_ACCOUNT_ID) return { ok: false, reason: 'unknown-account' }
      // No coin's payload is ever operated: not another scheme, another type, a key path, a chain or a network.
      const ours = request.scheme === VAULT_SCHEME && request.payloadType === PASSWORD_ENTRY && request.path === '' &&
        request.context.chain === undefined && request.context.network === undefined
      if (!ours) return { ok: false, reason: 'unsupported' }
      if (request.payload.byteLength > VAULT_DESCRIPTOR.context.maxPayloadSize) return { ok: false, reason: 'payload-too-large' }
      if (vault.state() !== 'ready') return { ok: false, reason: 'locked' }
      const operation = operationOf(request.payload)
      if (operation === null) return { ok: false, reason: 'unsupported' }
      try {
        return await run(operation)
      } catch {
        return { ok: false, reason: 'failed' }
      }
    }
  }
}
