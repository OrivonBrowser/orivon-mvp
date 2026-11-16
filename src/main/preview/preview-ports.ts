// What the parts of the preview feature say to each other, with no Electron in it: the ask a provider makes, the answer it gets, the
// hooks a preview's session calls, and the surface that shows one. The host (`preview-host.ts`) is the rules over these; the surface
// (`preview-surface.ts`) is the browser's windows and sessions behind them.

import type { CodeFailure } from '../../protocols/verifier-host/protocol.js'
import type { InspectPlan, InspectWatcher, InspectedPicture, InspectionResult } from './preview-inspect-rules.js'
import type { PageReading } from './preview-inspect-collect.js'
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

/** What a preview's session calls: the reply to a request of the preview's own address, whether any other request stays inside what the preview shows, and the count of what it turned away (with the address, when the session has one to give). */
export interface PreviewHooks {
  readonly answer: (request: Request) => Promise<Response>
  readonly allows: (url: string) => boolean
  readonly blocked: (url?: string) => void
}

/** A call of `previewInspect` as the provider hands it over: the ask of a preview, and what to look at. */
export interface InspectAsk extends PreviewAsk {
  readonly plan: InspectPlan
}

export type InspectOutcome =
  | { readonly ok: true, readonly result: InspectionResult }
  /** The content is not kept in the space of the site that asked, or the bounds on inspections are all taken, or the view could not be set up. */
  | { readonly ok: false, readonly why: 'not-kept' | 'limit' | 'unavailable' }
  /** The node side could not say what is kept. */
  | { readonly ok: false, readonly why: 'failed', readonly failure: CodeFailure }

/** Runs the folder of a site in a view nobody sees and says what it came to, or says why it did not. */
export type PreviewInspector = (ask: InspectAsk) => Promise<InspectOutcome>

/** What the view read of the page and made of it, once it was ended. `wiped` is whether its session could be emptied; it never rejects. */
export interface InspectionReading {
  readonly page: PageReading | undefined
  readonly picture: InspectedPicture | undefined
  readonly wiped: boolean
}

/** A call of `previewInspectFolder` as the provider hands it over: who is asking, what to look at, and the folder as a CAR it hands in. */
export interface InspectFolderAsk {
  readonly caller: string
  readonly origin: string | undefined
  readonly sender: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
  readonly plan: InspectPlan
  readonly car: Uint8Array
}

export type InspectFolderOutcome =
  | { readonly ok: true, readonly result: InspectionResult }
  /** The CAR is not a folder the browser will run, the bounds on inspections are all taken, or the view could not be set up. */
  | { readonly ok: false, readonly why: 'invalid' | 'limit' | 'unavailable' }

/** Runs the folder a site hands in as a CAR in a view nobody sees, keeping nothing of it, and says what it came to, or says why it did not. */
export type FolderInspector = (ask: InspectFolderAsk) => Promise<InspectFolderOutcome>

/** What the browser answers a site that holds `preview` and `inspect`: a tab to show a folder, and a look at one nobody sees, kept or handed in. */
export type PreviewAccess = PreviewOpener & { readonly inspect: PreviewInspector, readonly inspectFolder: FolderInspector }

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
  /**
   * Runs the folder of `owner` in `slot` in a view that is never shown, for at most `budgetMs`, and reads and ends it: what it heard goes to
   * `watcher` as it happens. It rejects only when the session could not be set up; every other ending is a reading.
   */
  inspect: (slot: number, owner: PreviewOwner, hooks: PreviewHooks, plan: InspectPlan, budgetMs: number, signal: AbortSignal, watcher: InspectWatcher) => Promise<InspectionReading>
}
