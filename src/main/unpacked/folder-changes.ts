// What a reload of a folder finds when it reads the folder again: the entries the folder declares now that nothing installed from it holds, the ones it no longer declares,
// and the ones whose declaration moved; and the words that say so, in the question about removing and in the line a card shows once the reload is done. Pure.
import type { Manifest } from '../../contracts/index.js'
import type { InstallPlan, PlanItem } from '../integrations/install-plan.js'
import { UNPACKED_SOURCE_FACT, unpackedOriginLine, unpackedPlaceOf } from '../integrations/unpacked-words.js'
import type { InstalledRow } from '../integrations/update-plan.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

export interface FolderChanges {
  /** Declared now and not installed: the install asks about these. */
  readonly added: readonly PlanItem[]
  /** Installed and no longer declared, except a library, which goes with the last integration of its folder. */
  readonly gone: readonly InstalledRow[]
  /** The names of the installed entries whose declaration is another one now. */
  readonly moved: readonly string[]
}

export const NO_CHANGES: FolderChanges = { added: [], gone: [], moved: [] }

/** What the folder declares in `plan` against the rows `held` that are installed from it. */
export function changesOf (held: readonly InstalledRow[], plan: InstallPlan): FolderChanges {
  const offered = new Map(plan.items.map((item) => [item.id, item]))
  const installed = new Set(held.map((row) => row.id))
  return {
    added: plan.items.filter((item) => !installed.has(item.id)),
    gone: held.filter((row) => !offered.has(row.id) && row.declaration.type !== 'library'),
    moved: held.flatMap((row) => {
      const next = offered.get(row.id)
      return next === undefined || next.declarationHash === row.declarationHash ? [] : [next.declaration.name]
    })
  }
}

/**
 * Whether what is installed from the folder is what its manifest declares: no declared entry is missing and no held one is gone. An extension is installed by the extension
 * subsystem and a library goes with the last entry of its folder, so neither counts. What a card says is loaded must not be less than what the folder holds.
 */
export function declaresWhatIsLoaded (manifest: Pick<Manifest, 'integrations'>, origin: string, rows: readonly InstalledRow[]): boolean {
  const declared = manifest.integrations ?? []
  const ids = new Set(declared.map((declaration) => `${origin}#${declaration.id}`))
  const held = new Set(rows.map((row) => row.id))
  return declared.every((declaration) => declaration.type === 'extension' || held.has(`${origin}#${declaration.id}`)) && rows.every((row) => row.declaration.type === 'library' || ids.has(row.id))
}

const MOST_NAMED = 3

/** Names in a sentence: "A", "A and B", "A, B and C", and past three "A, B, C and 2 more". */
export function listOf (names: readonly string[]): string {
  if (names.length > MOST_NAMED) return `${names.slice(0, MOST_NAMED).join(', ')} and ${String(names.length - MOST_NAMED)} more`
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`
}

/** The button that removes, by index: the other, `KEEP`, is what every way out of the question answers. */
export const REMOVE = 1
export const KEEP = 0

/** The question asked before an entry the folder no longer declares is removed: the reload goes on only when the person presses Remove. */
export function removalQuestion (folder: string, gone: readonly InstalledRow[]): QuestionSpec {
  const names = gone.map((row) => row.declaration.name)
  const one = names.length === 1
  return {
    kind: 'confirm',
    origin: unpackedOriginLine(folder),
    title: one ? `Remove ${names[0] ?? ''} from your browser?` : `Remove ${String(names.length)} integrations from your browser?`,
    message: `${unpackedPlaceOf(folder, true)} no longer declares ${listOf(names)}. Reloading removes ${one ? 'it' : 'them'} from your browser, and what ${one ? 'it was' : 'they were'} allowed with ${one ? 'it' : 'them'}.`,
    facts: [UNPACKED_SOURCE_FACT],
    buttons: [one ? 'Keep it' : 'Keep them', 'Remove'],
    cancelId: KEEP,
    guarded: [REMOVE]
  }
}

export interface ChangeNames {
  readonly added: readonly string[]
  readonly updated: readonly string[]
  readonly removed: readonly string[]
}

/** What a reload changed, one sentence for each of the three that did; undefined when it changed no entry. */
export function changesLine (names: ChangeNames): string | undefined {
  const parts = [
    ...(names.added.length === 0 ? [] : [`Added ${listOf(names.added)}.`]),
    ...(names.updated.length === 0 ? [] : [`Updated ${listOf(names.updated)}.`]),
    ...(names.removed.length === 0 ? [] : [`Removed ${listOf(names.removed)}.`])
  ]
  return parts.length === 0 ? undefined : parts.join(' ')
}

/** What the last try of a folder says once its entries are loaded: how many the folder holds, then what changed. */
export const loadedWords = (count: number, changes: string | undefined): string => `Loaded ${String(count)} ${count === 1 ? 'integration' : 'integrations'}.${changes === undefined ? '' : ` ${changes}`}`
