// Which web contents are a widget's page. A widget's view is in no tab, so a question its page asks has no tab of its own to be
// drawn in; the places that draw questions refuse it. Electron's types only: the contents are only ever a key or a listener's place.
import type { WebContents } from 'electron'
import { PAGE_DIALOG_CHANNEL, PAGE_PRINT_CHANNEL } from '../channels.js'

const pages = new WeakSet<object>()

/**
 * Answers what the preload sends for a widget's page as nobody answering: `prompt` returns null and nothing prints.
 * `alert` and `confirm` never reach main, the view being made with no dialogs (`widget-host.ts`).
 */
export function refuseWidgetDialogs (contents: Pick<WebContents, 'ipc'>): void {
  contents.ipc.on(PAGE_DIALOG_CHANNEL, (event) => { event.returnValue = null })
  contents.ipc.on(PAGE_PRINT_CHANNEL, (event) => { event.returnValue = false })
}

/** Records that `contents` is a widget's page. */
export function markWidgetPage (contents: object): void {
  pages.add(contents)
}

/** Whether `contents` is a widget's page, which is no tab. */
export function isWidgetPage (contents: unknown): boolean {
  return typeof contents === 'object' && contents !== null && pages.has(contents)
}
