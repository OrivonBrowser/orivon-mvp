// The text of `keystore.json`, read so that no save loses what this build cannot read: an account it cannot use (a newer build wrote it, a hand
// edit left it, it repeats an id, it lies past the limit) stays in the file as it was written, in its place, and a readable account keeps the keys it
// does not know. A kept account is never one the keystore holds, so it is never listed, opened or signed with; its sealed bytes are copied, not opened.
import { composeKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { unknownMembers } from '../integrations/unread-rows.js'

export const FILE_VERSION = 1
export const MAX_ACCOUNTS = 64
export const MAX_LABEL = 100
const WORD_COUNTS: readonly number[] = [12, 15, 18, 21, 24]
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'accounts'])

/** What the file keeps of one account. `sealed` is the phrase under the keyring, base64. */
export interface StoredAccount {
  readonly id: string
  readonly label: string
  readonly createdAt: number
  readonly words: number
  readonly backedUp: boolean
  readonly sealed: string
}

function isStored (value: unknown): value is StoredAccount {
  if (typeof value !== 'object' || value === null) return false
  const account = value as Record<string, unknown>
  return typeof account['id'] === 'string' && account['id'] !== '' && account['id'].length <= 64 &&
    typeof account['label'] === 'string' && account['label'].length <= MAX_LABEL &&
    typeof account['createdAt'] === 'number' && Number.isFinite(account['createdAt']) &&
    typeof account['words'] === 'number' && WORD_COUNTS.includes(account['words']) &&
    typeof account['backedUp'] === 'boolean' &&
    typeof account['sealed'] === 'string' && account['sealed'] !== ''
}

const shape: KeptShape<StoredAccount> = {
  read: (value) => isStored(value) ? { id: value.id, label: value.label, createdAt: value.createdAt, words: value.words, backedUp: value.backedUp, sealed: value.sealed } : undefined,
  keyOf: (account) => account.id,
  nameOf: (value) => typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string' ? (value as { id: string }).id : undefined,
  known: new Set(['id', 'label', 'createdAt', 'words', 'backedUp', 'sealed']),
  fingerprintOf: (account) => String(account.createdAt),
  write: (account) => JSON.stringify(account),
  limit: { max: MAX_ACCOUNTS, keep: 'first' }
}

/** A keystore as the file has it: the accounts this build reads, and where everything else of the file stands. */
export interface ReadKeystore {
  readonly accounts: StoredAccount[]
  readonly layout: KeptLayout
}

export const EMPTY_KEYSTORE: ReadKeystore = { accounts: [], layout: { kept: [], order: [], carried: new Map(), top: '' } }

/** The keystore a file's text is, or undefined when the text is not a keystore of this version: not JSON, not an object, another version, or no list of accounts. */
export function readKeystore (text: string): ReadKeystore | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const { version, accounts } = parsed as { version?: unknown, accounts?: unknown }
  if (version !== FILE_VERSION || !Array.isArray(accounts)) return undefined
  const { records, layout } = scanKept(shape, writtenList(accounts as unknown[], text, 'accounts'), unknownMembers(undefined, text, FILE_KEYS))
  return { accounts: records, layout }
}

/** The text of the file for `accounts`, and the layout that text has: the kept accounts in their places and the keys this build does not know. */
export function composeKeystore (accounts: readonly StoredAccount[], layout: KeptLayout): { readonly text: string, readonly layout: KeptLayout } {
  const composed = composeKept(shape, accounts, layout)
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":${String(FILE_VERSION)},"accounts":[${composed.parts.join(',')}]${top}}`, layout: composed.layout }
}
