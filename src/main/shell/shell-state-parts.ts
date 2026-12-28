// The registry a feature adds a field of the chrome's state through: one
// ShellStatePart per feature, listed in SHELL_STATE_PARTS. The field itself is
// one line in `ShellState` (tab-types.ts). window-state.ts reads every part on
// each push and starts every part's watcher with the window.
import { contain } from './contain.js'
import { bookmarkedStatePart } from './bookmarks-bar/bar-state.js'
import { contentBlockedStatePart } from './state/content-blocked.js'
import { addressBarStatePart } from './state/address-bar.js'
import { aiAgentStatePart } from './state/ai-agent.js'
import { groupsStatePart } from './state/groups.js'
import { downloadsStatePart } from './state/downloads.js'
import { entryChangesStatePart } from './state/entry-changes.js'
import { extensionsStatePart } from './state/extensions.js'
import { filesFailedStatePart } from './state/files-failed.js'
import { fullScreenStatePart } from './state/full-screen.js'
import { homeStatePart } from './state/home.js'
import { integrationWaitStatePart } from './state/integration-wait.js'
import { loginsStatePart } from '../passwords/logins-state.js'
import { networksStatePart } from './state/networks.js'
import { paymentsStatePart } from './state/payments.js'
import { popupsBlockedStatePart } from './state/popups-blocked.js'
import { sharingStatePart } from './state/sharing.js'
import { shortcutsStatePart } from './state/shortcuts.js'
import { sidePanelStatePart } from './state/side-panel.js'
import { siteAccessStatePart } from './state/site-access.js'
import { tunnelStatePart } from './state/tunnel.js'
import { updateOfferedStatePart } from './state/update-offered.js'
import type { ShellState, TabsSnapshot } from './tab-types.js'
import type { WindowContext } from './window-context.js'

export interface ShellStatePart {
  readonly name: string
  /** What this part adds to one push. Runs on every push, so it reads memory, never a disk. */
  read: (ctx: WindowContext, tabs: TabsSnapshot) => Partial<ShellState>
  /** Calls `push` when the part's source changes; returns the stop, run when the window closes. */
  watch?: (ctx: WindowContext, push: () => void) => () => void
}

/** One line per feature, alphabetical by name. */
export const SHELL_STATE_PARTS: readonly ShellStatePart[] = [
  addressBarStatePart,
  aiAgentStatePart,
  bookmarkedStatePart,
  contentBlockedStatePart,
  downloadsStatePart,
  entryChangesStatePart,
  extensionsStatePart,
  filesFailedStatePart,
  fullScreenStatePart,
  groupsStatePart,
  homeStatePart,
  integrationWaitStatePart,
  loginsStatePart,
  networksStatePart,
  paymentsStatePart,
  popupsBlockedStatePart,
  sharingStatePart,
  shortcutsStatePart,
  sidePanelStatePart,
  siteAccessStatePart,
  tunnelStatePart,
  updateOfferedStatePart
]

/** What every part adds to a push, merged. A part that throws adds nothing to that push. */
export function readStateParts (ctx: WindowContext, tabs: TabsSnapshot, parts: readonly ShellStatePart[] = SHELL_STATE_PARTS): Partial<ShellState> {
  return Object.assign({}, ...parts.map((part) => contain(`state part ${part.name}`, {}, () => part.read(ctx, tabs)))) as Partial<ShellState>
}

/** Starts every part's watcher; the returned function stops them all. A watcher that throws, on start or on stop, is skipped. */
export function watchStateParts (ctx: WindowContext, push: () => void, parts: readonly ShellStatePart[] = SHELL_STATE_PARTS): () => void {
  const stops = parts.flatMap((part) => {
    const stop = part.watch === undefined ? undefined : contain(`state part ${part.name} watch`, undefined, () => part.watch?.(ctx, push))
    return stop === undefined ? [] : [() => { contain(`state part ${part.name} stop`, undefined, stop) }]
  })
  return () => { for (const stop of stops) stop() }
}
