// Answers a component host's question "does my integration hold its network now?", which the host document asks at each start of
// the component's Worker. The answer is read from the browser's record when asked and never kept, so a Worker started after the
// grant was taken back is built without sockets. No Electron import: the web contents are given as the slice used here.
import { INTEGRATION_HOST_EGRESS_CHANNEL } from '../channels.js'

/** The part of a host's web contents this file uses. */
export interface EgressContents {
  readonly ipc: { readonly handle: (channel: string, listener: (event: { readonly senderFrame: unknown }) => unknown) => void }
  /** The host's main frame now, or null once the document is gone. */
  readonly mainFrame: () => unknown
}

/**
 * Registers the answer on `contents`. Only the host's main frame is answered; any other frame (or a document that has gone) is told
 * no, so a frame the host's page could open learns nothing and gets nothing.
 */
export function answerEgressAsks (contents: EgressContents, holds: () => boolean): void {
  contents.ipc.handle(INTEGRATION_HOST_EGRESS_CHANNEL, (event) => {
    const frame = contents.mainFrame()
    return frame !== null && event.senderFrame === frame && holds()
  })
}
