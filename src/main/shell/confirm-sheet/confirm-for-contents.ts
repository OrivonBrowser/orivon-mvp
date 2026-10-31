// A confirmation asked on the tab a page is in, found from its web contents. The wallet knows the page that called it
// only as the web contents the transport saw, so this finds the window and tab that hold them and asks there. A page
// that is not a tab (a hidden page, a guest, a view that has closed) has no place to ask, and the answer is `cancelled`.
import type { WebContents } from 'electron'
import type { WindowRegistry } from '../window-registry.js'
import { openConfirmation, type ConfirmOptions, type Confirmation } from './ask-confirmation.js'
import type { ConfirmSpec } from './confirm-spec.js'

/** Opens `spec` on the tab that holds `contents`. */
export type OpenForContents = (contents: unknown, spec: ConfirmSpec, options?: ConfirmOptions) => Confirmation

export interface OpenForContentsDeps {
  readonly windows: Pick<WindowRegistry, 'findTab'>
  readonly open: typeof openConfirmation
}

const refused = (): Confirmation => ({ answer: Promise.resolve('cancelled'), failed: async () => {}, finish: () => {} })

export function createOpenForContents (deps: OpenForContentsDeps): OpenForContents {
  return (contents, spec, options) => {
    if (typeof contents !== 'object' || contents === null) return refused()
    const place = deps.windows.findTab(contents as WebContents)
    return place === null ? refused() : deps.open(place.window, place.tabId, spec, options)
  }
}

let bound: OpenForContents | undefined

/** What the wallet calls. Until the shell binds the real one the answer is `cancelled`: nothing is asked and nothing signed. */
export const openConfirmationForContents: OpenForContents = (contents, spec, options) => bound === undefined ? refused() : bound(contents, spec, options)

export function bindOpenForContents (open: OpenForContents | undefined): void {
  bound = open
}
