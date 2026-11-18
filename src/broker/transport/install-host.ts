// What `integrations.install` needs from main: the part of an install that is not the broker's. The transport checks the shape of the page's message
// and derives the origin from the sending frame; main decides the rest from the sending tab and not from the payload, the person's own press and the
// sheet included (src/main/page-install/). Types only: nothing here performs I/O.

import type { InstallOutcome, InstallRequest } from '../../contracts/index.js'

export interface InstallBegin {
  /** The origin the transport derived from the sending frame: the page that asks. */
  readonly origin: string
  readonly request: InstallRequest
  /** The sending WebContents, opaque here: the tab the sheet is shown on and the input the browser saw on it. */
  readonly sender: unknown
  /** True while the tab's top frame is still on `origin`. */
  readonly stillOn: () => boolean
  /** Aborts when the call's own budget ends: nothing may be shown for a call whose answer the page will never get. */
  readonly abandoned: AbortSignal
}

export interface InstallHost {
  /** Asks the person, in the browser's own sheet, and resolves how it ended. Never rejects for a refusal: that is the outcome `refused`. */
  begin (call: InstallBegin): Promise<InstallOutcome>
}
