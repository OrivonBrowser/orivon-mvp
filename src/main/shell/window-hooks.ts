// What a feature does when a window opens or closes, without window.ts naming it.
// One line per hook in WINDOW_HOOKS, alphabetical.
import { windowStateRecorder } from '../window-state/window-state-recorder.js'
import type { WindowContext } from './window-context.js'
import type { ShellWindowOptions } from './window-options.js'
import { restoreOffer } from '../session-restore/restore-offer.js'
import { sessionRecorder } from '../session-restore/session-hook.js'
import { unsavedPagesHook } from './closing/unsaved-pages-hook.js'
import { sidePanelHook } from '../side-panel/side-panel-hook.js'
import { tabGroupsHook } from '../tab-groups/groups-hook.js'
import { windowsTaskbar } from '../os/windows-taskbar-real.js'

export interface WindowHook {
  readonly name: string
  /** The first tabs exist and the window is not shown yet. */
  opened?: (ctx: WindowContext, options: ShellWindowOptions) => void
  /** In the window's `close`, before its tabs are disposed: the views are still alive. */
  closing?: (ctx: WindowContext) => void
}

export const WINDOW_HOOKS: readonly WindowHook[] = [
  restoreOffer,
  sessionRecorder,
  sidePanelHook,
  tabGroupsHook,
  // Stays after sessionRecorder: closing/quit-gate.ts's listener has to run ahead of the recorder's.
  unsavedPagesHook,
  windowStateRecorder,
  windowsTaskbar
]

/** A page window is not part of the session, is not remembered as where the window was, and has no panel or groups. */
export const PAGE_WINDOW_HOOKS: readonly WindowHook[] = [windowsTaskbar]

/** A hook that throws is logged and skipped: a throw out of a window event would reach Electron's error dialog. */
export function runWindowHooks (
  phase: 'opened' | 'closing', ctx: WindowContext, options: ShellWindowOptions, hooks: readonly WindowHook[] = WINDOW_HOOKS
): void {
  for (const hook of hooks) {
    try {
      if (phase === 'opened') hook.opened?.(ctx, options)
      else hook.closing?.(ctx)
    } catch (error) {
      console.error(`[window] the ${hook.name} hook failed on ${phase}:`, error)
    }
  }
}
