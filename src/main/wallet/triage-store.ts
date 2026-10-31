// The one piece of the wallet that is kept: which group of addresses each caller is given and how far each code's counter
// has run (`../../wallet/address-groups.ts`). It lives in `<userData>/wallet/triage.json`, written whole and atomically, and
// is held in memory alone when no folder is given (a private session). The registry, not this file, says which Crypto is
// active and which list is a code's default.
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { SiteChoice, TriageEdit, TriageState } from '../../wallet/address-groups.js'
import { parseTriageState } from '../../wallet/triage-state.js'

export const TRIAGE_FILE = 'triage.json'
export const TRIAGE_ASIDE_PREFIX = `${TRIAGE_FILE}.unreadable-`

export interface TriageStoreOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  readonly now?: () => number
  readonly log?: (message: string) => void
}

export type StoreEdit = TriageEdit | { readonly ok: false, readonly reason: 'unwritable' }

export interface TriageStore {
  state: () => TriageState
  /** Applies `change` and keeps what it answers. A refusal, or a file that cannot be written, leaves the state as it was: an index is never handed out that a restart would hand out again. */
  edit: (change: (state: TriageState) => TriageEdit) => StoreEdit
  /** Calls `listener` after each kept change. Returns the removal. */
  onChange: (listener: () => void) => () => void
}

/** A choice for a page on this computer: never written to disk, as no grant of one is (security-model T13c). */
function isLocalChoice (choice: SiteChoice): boolean {
  const parsed = parsePrincipal(choice.principal)
  const origin = parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
  if (origin === undefined) return false
  try {
    return isLoopbackHost(new URL(origin).hostname)
  } catch {
    return false
  }
}

const persistable = (state: TriageState): TriageState => ({ ...state, choices: state.choices.filter((choice) => !isLocalChoice(choice)) })

function load (dir: string, now: () => number, log: (message: string) => void): TriageState {
  const path = join(dir, TRIAGE_FILE)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[wallet] the address groups could not be read: ${(error as Error).message}`)
    return emptyTriageState()
  }
  let parsed: ReturnType<typeof parseTriageState> | undefined
  try {
    parsed = parseTriageState(JSON.parse(text) as unknown, { acceptPrincipal: (principal) => parsePrincipal(principal) !== null })
  } catch {
    parsed = undefined
  }
  if (parsed?.ok === true) return parsed.state
  const aside = `${TRIAGE_ASIDE_PREFIX}${String(now())}`
  try {
    renameSync(path, join(dir, aside))
    log(`[wallet] the address groups file was not one this version wrote, and was kept as ${aside}`)
  } catch (error) {
    log(`[wallet] the address groups file could not be set aside: ${(error as Error).message}`)
  }
  return emptyTriageState()
}

export function createTriageStore (options: TriageStoreOptions = {}): TriageStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  if (dir !== undefined) mkdirSync(dir, { recursive: true })
  let current = dir === undefined ? emptyTriageState() : load(dir, options.now ?? Date.now, log)
  const listeners = new Set<() => void>()
  return {
    state: () => current,
    edit (change) {
      const edit = change(current)
      if (!edit.ok) return edit
      if (dir !== undefined) {
        try {
          writeFileAtomic(join(dir, TRIAGE_FILE), `${JSON.stringify(persistable(edit.state))}\n`, 0o600)
        } catch (error) {
          log(`[wallet] the address groups could not be saved: ${(error as Error).message}`)
          return { ok: false, reason: 'unwritable' }
        }
      }
      current = edit.state
      for (const listener of [...listeners]) listener()
      return edit
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
