// The windows and sessions behind a preview: the tab beside the one that asked, the view with no preload, the session that serves it and
// the emptying of that session when the tab is gone, and the view of an inspection, which no window holds. Tied to Electron and to the
// shell's tabs; what decides whether a preview opens or an inspection runs at all is `preview-host.ts`.

import type { Session, WebContents } from 'electron'
import { endOf } from '../shell/tab-commands.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { runInspection } from './preview-inspect-view.js'
import type { InspectPlan, InspectWatcher } from './preview-inspect-rules.js'
import type { InspectionReading, PreviewHooks, PreviewSurface, ShownPreview } from './preview-ports.js'
import { previewOrigin, previewPartition, shortCid, type PreviewOwner } from './preview-rules.js'
import { configurePreviewSession, lockPreview, makePreviewView, wipePreviewSession } from './preview-session.js'

export interface PreviewSurfaceInputs {
  readonly windows: Pick<WindowRegistry, 'findTab' | 'focused'>
  /** The page with this id, if it is still there: the one that asked for the preview. */
  readonly contentsOf: (id: number) => WebContents | undefined
}

export function createPreviewSurface (inputs: PreviewSurfaceInputs): PreviewSurface {
  const sessions = new Map<number, Promise<Session>>()
  const shown = new Map<number, WebContents>()

  /** The session of `slot`, set up the first time the slot is used and kept for the life of the process: it is emptied on every close, so it is the same empty session each time. */
  async function sessionOf (slot: number, hooks: PreviewHooks): Promise<Session> {
    let made = sessions.get(slot)
    if (made === undefined) {
      made = configurePreviewSession(slot, hooks)
      sessions.set(slot, made)
      made.catch(() => { sessions.delete(slot) })
    }
    return await made
  }

  function reveal (slot: number): void {
    const contents = shown.get(slot)
    const holder = contents === undefined || contents.isDestroyed() ? undefined : inputs.windows.findTab(contents)
    holder?.window.tabs.activateTab(holder.tabId)
  }

  async function show (slot: number, owner: PreviewOwner, hooks: PreviewHooks): Promise<ShownPreview | 'no-window' | 'no-room'> {
    const asker = owner.sender === undefined ? undefined : inputs.contentsOf(owner.sender)
    const beside = asker === undefined || asker.isDestroyed() ? undefined : inputs.windows.findTab(asker) ?? undefined
    const window = beside?.window ?? inputs.windows.focused()
    if (window === undefined) return 'no-window'
    if (!window.tabs.hasRoom()) return 'no-room'
    const target = await sessionOf(slot, hooks)
    const view = makePreviewView(target)
    const contents = view.webContents
    lockPreview(contents, owner.cid, hooks.blocked)
    // Read before the tab exists, as the tab menu's own "new tab to the right" does.
    const at = beside === undefined ? undefined : endOf(window.tabs.getState(), beside.tabId) + 1
    const id = window.tabs.openPreview(view, { cid: owner.cid, short: shortCid(owner.cid) }, previewPartition(slot), `${previewOrigin(owner.cid)}/`)
    if (id === undefined) {
      contents.close()
      return 'no-room'
    }
    if (beside !== undefined && at !== undefined) {
      const fresh = window.tabs.record(id)
      if (fresh !== undefined) fresh.groupId = window.tabs.record(beside.tabId)?.groupId ?? null
      window.tabs.moveTab(id, at)
    }
    shown.set(slot, contents)
    const closed = new Promise<boolean>((resolve) => {
      contents.once('destroyed', () => {
        if (shown.get(slot) === contents) shown.delete(slot)
        wipePreviewSession(target).then(() => true, () => false).then(resolve, () => { resolve(false) })
      })
    })
    return { closed }
  }

  /** Runs the folder in a view no window holds, in the session of its slot, which every close of an inspection empties as a tab's does. */
  async function inspect (slot: number, owner: PreviewOwner, hooks: PreviewHooks, plan: InspectPlan, budgetMs: number, signal: AbortSignal, watcher: InspectWatcher): Promise<InspectionReading> {
    const session = await sessionOf(slot, hooks)
    return await runInspection({ session, cid: owner.cid, hooks, plan, budgetMs, signal, watcher })
  }

  return { reveal, show, inspect }
}
