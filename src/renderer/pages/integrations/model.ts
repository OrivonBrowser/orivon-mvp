// What the page works out from the registry's rows, with no DOM: the counts in the sidebar, the groups of a type, where
// a dropped or nudged row lands, and the words said for it. Everything the views decide that a test can pin is here.
import type { IntegrationGroup, IntegrationRow, IntegrationType, RowHealth, Snapshot } from './types.js'

/** A row, told apart from the others of its integration by its key. */
export const rowKey = (row: Pick<IntegrationRow, 'id' | 'key'>): string => `${row.id}\n${row.key}`

/** The integrations of a type: one for each id, however many keys it answers. */
export function countOf (snapshot: Snapshot, type: IntegrationType): number {
  return new Set(snapshot.rows.filter((row) => row.type === type).map((row) => row.id)).size
}

/** The groups of a type, in the order main listed them. */
export function groupsOf (snapshot: Snapshot, type: IntegrationType): readonly IntegrationGroup[] {
  return snapshot.groups.filter((group) => group.type === type)
}

/** The rows of one group, in the person's order. */
export function rowsOf (snapshot: Snapshot, group: Pick<IntegrationGroup, 'type' | 'key'>): IntegrationRow[] {
  return snapshot.rows.filter((row) => row.type === group.type && row.key === group.key).sort((a, b) => a.order - b.order)
}

/** Whether any row needs the person: it cannot answer until they act, or it fails. */
export function needsAttention (snapshot: Snapshot): boolean {
  return snapshot.rows.some((row) => row.state !== 'off' && (row.health.status === 'needs-setup' || row.health.status === 'failing'))
}

/**
 * Where a row dropped at `index` of the list as it stands (counted with the dragged row still in it) lands once it is
 * lifted out: the registry counts a move among the other rows.
 */
export function dropIndex (rows: readonly IntegrationRow[], id: string, index: number): number {
  const from = rows.findIndex((row) => row.id === id)
  return from !== -1 && index > from ? index - 1 : index
}

/** The place a row nudged by `delta` lands, or null at the end of the list or for a row that is not in it. */
export function nudgedIndex (rows: readonly IntegrationRow[], id: string, delta: -1 | 1): number | null {
  const from = rows.findIndex((row) => row.id === id)
  if (from === -1) return null
  const to = from + delta
  return to < 0 || to >= rows.length ? null : to
}

/** What a screen reader hears after a move: 'MINE moved to 2 of 5'. */
export function movedWords (name: string, toIndex: number, total: number): string {
  return `${name} moved to ${String(toIndex + 1)} of ${String(total)}`
}

/** The words for a row Orivon switched off: they replace the health words, and the row offers no switch. */
export const turnedOffWords = (reason: string): string => `Turned off by Orivon: ${reason}`

/** Whether the row has a switch, Default or Make default: not one Orivon turned off. */
export const offersControls = (row: Pick<IntegrationRow, 'turnedOff'>): boolean => row.turnedOff === undefined

/** Whether a Remove is shown on the row itself, which is the way out of a row Orivon turned off: installed, in a normal window. */
export const showsRemove = (row: Pick<IntegrationRow, 'turnedOff' | 'builtIn'>, isPrivate: boolean): boolean => row.turnedOff !== undefined && !row.builtIn && !isPrivate

/** What a row says of its health: a word for a working one, the reason for one that needs the person or that is not the one in use. */
export function healthWords (health: RowHealth): string {
  switch (health.status) {
    case 'working': return 'Working'
    case 'starting': return 'Starting'
    case 'off': return health.reason ?? 'Off'
    case 'needs-setup': return health.reason === undefined ? 'Needs setup' : `Needs setup: ${health.reason}`
    case 'failing': return health.reason === undefined ? 'Failing' : `Failing: ${health.reason}`
  }
}

/** The words for a refusal from main. A reason this page has no words for is said plainly, never as a code. */
export function refusalWords (reason: string, detail?: string): string {
  switch (reason) {
    case 'private-session': return 'Integrations are added, removed and allowed in a normal window.'
    case 'built-in': return 'A built-in can be turned off, but it is never removed.'
    case 'turned-off': return 'Orivon turned this off, so it cannot be turned on.'
    case 'unknown-entry': return 'That integration is no longer here.'
    case 'not-switchable': return 'A payment is never available in a private window.'
    case 'host-running': return 'It is still running for a site. Close that site and try again.'
    case 'not-saved': return 'That change could not be saved.'
    case 'unavailable': return 'This cannot be done in this build.'
    case 'failed': return detail ?? 'That could not be done.'
    default: return 'That could not be done.'
  }
}

/** The switch on a Web3 Score provider's row that says whether the block list it publishes is used. */
export const BLOCK_LIST_TITLE = 'Use its block list'

/** The title of the Scores list's switch, and what it changes for the person, in either state. */
export const MIX_TITLE = 'Mix several providers'

export function mixDetail (on: boolean): string {
  const unlocks = 'Softer colours and automatic connection need the first provider and no warnings.'
  return on
    ? `The first provider that answers sets the level you see. ${unlocks}`
    : `Only the first provider is asked, so the others learn nothing about the sites you visit. ${unlocks}`
}
