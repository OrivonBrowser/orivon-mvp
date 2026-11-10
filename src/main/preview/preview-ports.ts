// What the parts of the preview feature say to each other, with no Electron in it: the ask a provider makes, the answer it gets, the
// hooks a preview's session calls, and the surface that shows one. The host (`preview-host.ts`) is the rules over these; the surface
// (`preview-surface.ts`) is the browser's windows and sessions behind them.

import type { CodeFailure } from '../../protocols/verifier-host/protocol.js'
import type { PreviewOwner } from './preview-rules.js'

/** A call of `previewOpen` as the provider hands it over: who is asking, for what, and the time and the end of interest the call has. */
export interface PreviewAsk extends PreviewOwner {
  readonly ms: number
  readonly signal: AbortSignal
}

export type PreviewOutcome =
  | { readonly ok: true }
  /** The content is not kept in the space of the site that asked: the answer for one never imported, too. */
  | { readonly ok: false, readonly why: 'not-kept' | 'limit' | 'no-window' }
  /** The node side could not say what is kept. */
  | { readonly ok: false, readonly why: 'failed', readonly failure: CodeFailure }

/** Opens the preview of a folder the caller keeps, or says why it did not. */
export type PreviewOpener = (ask: PreviewAsk) => Promise<PreviewOutcome>

/** What a preview's session calls: the reply to a request of the preview's own address, whether any other request stays inside what the preview shows, and the count of what it turned away. */
export interface PreviewHooks {
  readonly answer: (request: Request) => Promise<Response>
  readonly allows: (url: string) => boolean
  readonly blocked: () => void
}

/** A preview that is showing. `closed` settles once its tab is gone and its session has been emptied, with whether it could be; it never rejects. */
export interface ShownPreview {
  readonly closed: Promise<boolean>
}

export interface PreviewSurface {
  /** Brings the preview in `slot` to the front of its window. */
  reveal: (slot: number) => void
  /**
   * Shows the preview of `owner` in `slot`: a tab beside the one the call came from, in a session that answers through `hooks`, which are
   * the same for a slot every time. `no-window` when no window is open, `no-room` when the window holds as many tabs as it may.
   */
  show: (slot: number, owner: PreviewOwner, hooks: PreviewHooks) => Promise<ShownPreview | 'no-window' | 'no-room'>
}
