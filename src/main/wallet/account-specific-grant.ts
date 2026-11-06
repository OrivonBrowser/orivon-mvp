// The "Account (specific)" grants: what the person let one site's own integration (the Crypto it runs on the fly for that site alone) use of
// an Account, and the answers that took the question away. A grant is kept by (principal, scoped origin), apart from every row an install
// reads, so adding the same integration to the browser never carries it over: the installed integration answers for every site, and this
// grant was given for one. It names the declaration it was given for by hash, so a site that declares the integration differently is asked
// again. Only a remembered grant is written; one given for this visit, a decline and everything in a private session stay in memory. A record of
// the file that this build cannot read stays in it as it was written, in its place, through every save, and grants nothing.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { NO_KEPT, composeKept, dropKept, keepsUnreadable, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { isRecord, readStoredFile } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'

/** The load a grant was given on, as the code grants record it: files Orivon checked, or a page it could not check over https or over http. */
export type GrantedUnder = 'checked' | 'unchecked-https' | 'unchecked-http'

const GRANTED_UNDER: readonly unknown[] = ['checked', 'unchecked-https', 'unchecked-http']
const HASH = /^[0-9a-f]{64}$/
const FILE_VERSION = 1
/** The most grants kept; past it the one written longest ago is dropped. */
export const MAX_ACCOUNT_SPECIFIC_GRANTS = 2000
const MAX_TEXT = 200
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'grants'])

/** The Account the person picked for the integration. The label is shown in the site info; the ids say which Account answers. */
export interface GrantedAccount {
  readonly entryId: string
  readonly accountId: string
  readonly label: string
}

export interface AccountSpecificGrant {
  /** `integration:<origin>#<declarationId>` */
  readonly principal: string
  /** The site the integration runs for. */
  readonly origin: string
  /** SHA-256 of the declaration the person was asked about. */
  readonly declarationHash: string
  readonly account: GrantedAccount
  readonly duration: 'remembered' | 'this-time'
  readonly givenUnder?: GrantedUnder
}

export interface AccountSpecificGrants {
  /** True when remembered grants are kept on disk. */
  readonly persistent: boolean
  /** The grant for (principal, origin) given for exactly this declaration, or undefined. A grant given for another declaration is dropped here, so the next use asks again. */
  get: (principal: string, origin: string, declarationHash: string) => AccountSpecificGrant | undefined
  /** Keeps the grant, replacing any for the same (principal, origin). False when it is not one this store would read back. */
  grant: (grant: AccountSpecificGrant) => boolean
  /** The switch of the site info: takes the grant back. Whether there was one. */
  revoke: (principal: string, origin: string) => boolean
  /** What the site's integrations may use of an Account now, in the order they were given. */
  ofOrigin: (origin: string) => readonly AccountSpecificGrant[]
  /** Every grant, for the sources a hold is built from. */
  all: () => readonly AccountSpecificGrant[]
  /** The site's last page closed: what was given for this time ends, and so does every decline. A remembered grant stays. */
  endVisit: (principal: string) => void
  /** The integration is no longer one the site runs for itself (it was added to the browser): every grant of it ends, whatever its duration. */
  dropPrincipal: (principal: string) => void
  /** Delete: every grant of an integration of this origin, whatever its duration. How many. */
  forgetOrigin: (origin: string) => number
  /** Clear data: every grant. How many. */
  forgetAll: () => number
  /** The person closed the notice that no Account is there to answer: later uses of the same visit fail at once. */
  decline: (principal: string, origin: string) => void
  declined: (principal: string, origin: string) => boolean
  /** Told of the site whose grants changed, by a grant given or taken back. */
  onChange: (listener: (origin: string) => void) => () => void
  flush: () => Promise<void>
}

const keyOf = (principal: string, origin: string): string => `${principal}\n${origin}`

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT

function isOrigin (value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value
  } catch {
    return false
  }
}

/** The grant a value is, or undefined: the file is the person's to edit, so nothing is taken as it stands. */
function readGrant (value: unknown): AccountSpecificGrant | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { principal, origin, declarationHash, account, givenUnder } = value as Record<string, unknown>
  if (typeof principal !== 'string' || !isOrigin(origin)) return undefined
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration' || parsed.origin !== origin) return undefined
  if (typeof declarationHash !== 'string' || !HASH.test(declarationHash)) return undefined
  if (typeof account !== 'object' || account === null) return undefined
  const { entryId, accountId, label } = account as Record<string, unknown>
  if (!text(entryId) || !text(accountId) || !text(label)) return undefined
  if (givenUnder !== undefined && !GRANTED_UNDER.includes(givenUnder)) return undefined
  return { principal, origin, declarationHash, account: { entryId, accountId, label }, duration: 'remembered', ...(givenUnder === undefined ? {} : { givenUnder: givenUnder as GrantedUnder }) }
}

/** The grant as the file keeps it: a remembered one has no `duration`. */
const stored = ({ duration: _duration, ...rest }: AccountSpecificGrant): Omit<AccountSpecificGrant, 'duration'> => rest

const shape: KeptShape<AccountSpecificGrant> = {
  read: readGrant,
  keyOf: (grant) => keyOf(grant.principal, grant.origin),
  nameOf: (value) => isRecord(value) && typeof value['principal'] === 'string' && typeof value['origin'] === 'string' ? keyOf(value['principal'], value['origin']) : undefined,
  known: new Set(['principal', 'origin', 'declarationHash', 'account', 'givenUnder']),
  fingerprintOf: (grant) => grant.declarationHash,
  write: (grant) => JSON.stringify(stored(grant)),
  limit: { max: MAX_ACCOUNT_SPECIFIC_GRANTS, keep: 'last' }
}

export function createAccountSpecificGrants (filePath: string | null): AccountSpecificGrants {
  /** Insertion order is write order, so the first key is the grant written longest ago. */
  const held = new Map<string, AccountSpecificGrant>()
  const declines = new Set<string>()
  const listeners = new Set<(origin: string) => void>()
  let loaded = false
  /** Where the records this build cannot read stand among the ones it can, and the keys of the file it does not know. */
  let layout: KeptLayout = NO_KEPT
  /** A file is there that could be neither read nor copied: nothing is written over it, and the grants hold for this run. */
  let blocked = false
  const writer = filePath === null ? null : new DebouncedWriter(async () => { writeNow() })

  const changed = (origins: Iterable<string>): void => { for (const origin of new Set(origins)) for (const listener of [...listeners]) listener(origin) }

  function writeNow (): void {
    if (filePath === null) return
    load()
    if (blocked) {
      console.warn('[orivon] the Account (specific) grants file could not be read or copied, so nothing is written over it and the grants hold for this run only')
      return
    }
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const remembered = [...held.values()].filter((grant) => grant.duration === 'remembered')
      const composed = composeKept(shape, remembered, layout)
      const top = layout.top === '' ? '' : `,${layout.top}`
      writeFileAtomic(filePath, `{"version":${String(FILE_VERSION)},"grants":[${composed.parts.join(',')}]${top}}`)
      layout = composed.layout
    } catch (error) {
      console.error('[orivon] failed to persist the Account (specific) grants:', error)
      throw error
    }
  }

  /** Reads the file on first use. A file that is missing starts the store empty; one that cannot be used is copied beside itself first, and one that cannot even be copied is left as it is. */
  function load (): void {
    if (loaded) return
    loaded = true
    if (filePath === null) return
    const read = readStoredFile(filePath, FILE_VERSION, (message) => { console.warn(message) }, { list: 'grants' })
    if (read.kind === 'unreadable') blocked = !read.kept
    if (read.kind !== 'read') return
    const scanned = scanKept(shape, writtenList(read.file['grants'] as unknown[], read.text, 'grants'), unknownMembers(undefined, read.text, FILE_KEYS))
    layout = scanned.layout
    for (const grant of scanned.records) held.set(keyOf(grant.principal, grant.origin), grant)
    if (layout.kept.length > 0) console.warn(`[orivon] ${String(layout.kept.length)} Account (specific) grant records this build cannot read are kept as the file has them`)
  }

  function trim (): void {
    for (const key of held.keys()) {
      if (held.size <= MAX_ACCOUNT_SPECIFIC_GRANTS) break
      held.delete(key)
    }
  }

  /**
   * Drops every grant `drop` names, and with them the records of the file that this build reads and keeps all the same (one that repeats a grant, one past
   * the limit): left there, the next start would read them as live. The file is rewritten only when a remembered grant or such a record went. Returns how many
   * grants of the store went.
   */
  function remove (drop: (grant: AccountSpecificGrant) => boolean): number {
    load()
    let count = 0
    let wrote = false
    const origins: string[] = []
    for (const [key, grant] of [...held]) {
      if (!drop(grant)) continue
      held.delete(key)
      origins.push(grant.origin)
      count += 1
      if (grant.duration === 'remembered') wrote = true
    }
    const taken = dropKept<AccountSpecificGrant>(layout, drop)
    if (taken.dropped > 0) {
      layout = taken.layout
      wrote = true
    }
    if (wrote) writer?.schedule()
    if (count > 0) changed(origins)
    return count
  }

  /** Says how many records of the file that this build cannot read may belong to the site `origin` and stay in it: they grant nothing, and a Delete does not reach them. */
  function reportUnreadable (origin: string): void {
    const mine = layout.kept.filter((each) => each.record === undefined && each.text.includes(JSON.stringify(origin))).length
    if (mine > 0) console.warn(`[orivon] ${String(mine)} Account (specific) grant records this build cannot read stay in the file after the Delete of their site; they grant nothing`)
  }

  return {
    persistent: filePath !== null,

    get (principal, origin, declarationHash) {
      load()
      const found = held.get(keyOf(principal, origin))
      if (found === undefined) return undefined
      if (found.declarationHash === declarationHash) return found
      remove((each) => each.principal === principal && each.origin === origin)
      return undefined
    },

    grant (grant) {
      load()
      const kept = readGrant({ ...grant, duration: undefined })
      if (kept === undefined) return false
      // A record of the file for this caller and site that cannot be read is not given a second beside it; one that can be read is replaced.
      if (keepsUnreadable(layout, keyOf(grant.principal, grant.origin))) return false
      const replaced = dropKept<AccountSpecificGrant>(layout, (each) => each.principal === grant.principal && each.origin === grant.origin)
      layout = replaced.layout
      if (replaced.dropped > 0 && grant.duration === 'this-time') writer?.schedule()
      held.delete(keyOf(grant.principal, grant.origin))
      held.set(keyOf(grant.principal, grant.origin), { ...kept, duration: grant.duration })
      declines.delete(keyOf(grant.principal, grant.origin))
      trim()
      if (grant.duration === 'remembered') writer?.schedule()
      changed([grant.origin])
      return true
    },

    revoke (principal, origin) {
      return remove((grant) => grant.principal === principal && grant.origin === origin) > 0
    },

    ofOrigin (origin) {
      load()
      return [...held.values()].filter((grant) => grant.origin === origin)
    },

    all () {
      load()
      return [...held.values()]
    },

    endVisit (principal) {
      for (const key of [...declines]) if (key.startsWith(`${principal}\n`)) declines.delete(key)
      remove((grant) => grant.principal === principal && grant.duration === 'this-time')
    },

    dropPrincipal (principal) {
      for (const key of [...declines]) if (key.startsWith(`${principal}\n`)) declines.delete(key)
      remove((grant) => grant.principal === principal)
    },

    forgetOrigin (origin) {
      for (const key of [...declines]) if (key.endsWith(`\n${origin}`)) declines.delete(key)
      const count = remove((grant) => grant.origin === origin)
      reportUnreadable(origin)
      return count
    },

    forgetAll () {
      declines.clear()
      return remove(() => true)
    },

    decline (principal, origin) {
      declines.add(keyOf(principal, origin))
    },

    declined: (principal, origin) => declines.has(keyOf(principal, origin)),

    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    flush: async () => { await writer?.flush() }
  }
}
