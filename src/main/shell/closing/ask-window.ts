// Asking every page of one window before it closes. Nothing is destroyed here: "Stay" leaves
// the window as it was.
import type { WebContents } from 'electron'
import { askToLeave } from '../leave-page-prompt.js'
import type { TabRecord } from '../tab-types.js'
import type { ShellWindow } from '../window-registry.js'
import { askPage, mayObject } from './page-unload.js'

interface Page { readonly id: string, readonly record: TabRecord, readonly contents: WebContents }

/** The question under way in a window, and the tab it is about once one is shown. */
const asking = new WeakMap<ShellWindow, { answer: Promise<boolean>, about?: string }>()

function pagesToAsk ({ tabs }: ShellWindow): Page[] {
  return tabs.ids().flatMap((id) => {
    const record = tabs.record(id)
    return record !== undefined && mayObject(record) ? [{ id, record, contents: record.view.webContents }] : []
  })
}

export function hasPagesToAsk (shell: ShellWindow): boolean {
  return !shell.window.isDestroyed() && pagesToAsk(shell).length > 0
}

/** Brings the window and the tab being asked about back in front, for a second close while the question is open. */
export function showAsked (shell: ShellWindow): void {
  const about = asking.get(shell)?.about
  if (about === undefined || shell.window.isDestroyed()) return
  shell.tabs.activateTab(about)
  if (shell.window.isMinimized()) shell.window.restore()
  shell.window.focus()
}

/** True when every page of the window lets it go. Two askers of one window share the answer. */
export function askWindow (shell: ShellWindow): Promise<boolean> {
  const running = asking.get(shell)
  if (running !== undefined) return running.answer
  const state: { answer: Promise<boolean>, about?: string } = { answer: Promise.resolve(true) }
  asking.set(shell, state)
  state.answer = ask(shell, state).finally(() => { asking.delete(shell) })
  return state.answer
}

async function ask (shell: ShellWindow, state: { about?: string }): Promise<boolean> {
  const pages = pagesToAsk(shell)
  const objects = await Promise.all(pages.map(async ({ contents }) => await askPage(contents)))
  const stillHere = ({ id, record, contents }: Page): boolean => !shell.window.isDestroyed() && shell.tabs.record(id) === record && record.view.webContents === contents
  for (const [at, page] of pages.entries()) {
    if (objects[at] !== true || !stillHere(page)) continue
    state.about = page.id
    showAsked(shell)
    // A tab closed or moved while its question was open is no longer this window's to keep.
    if (!await askToLeave(page.contents) && stillHere(page)) return false
  }
  return true
}
