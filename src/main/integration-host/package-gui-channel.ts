// The calling half of a package's own page (`PackageInfo.guiHost`): the page's end of a port, joined to the declaration's channel that holds only what it `uses`. The browser answers a call of the
// page through the same doors as a call of the declaration's own page, so the grants, the person's answers, the install question and the budgets are the declaration's. The page may ask to use
// a code, call one and read or cancel a stream; anything else a page sends is not what its surface can say, and ends the page. No Electron: the port is given as functions.
import type { Principal } from '../../broker/policy/principal.js'
import type { ToIntegration } from '../../integrations/host-protocol.js'
import type { ChannelHub } from './channel-hub.js'

/** What a package's page may say to the browser: the other messages of the host protocol are the host document's own. */
const PAGE_MESSAGES: ReadonlySet<unknown> = new Set(['use', 'call-code', 'pull', 'cancel'])

/** The page's end of the port, as functions: what the browser says to the page, what the page says to the browser, and the end of the port. */
export interface GuiPort {
  readonly post: (message: ToIntegration) => void
  readonly onMessage: (listener: (data: unknown) => void) => void
  readonly close: () => void
}

export interface GuiConnection {
  /** Ends every call in flight and the port. */
  readonly close: () => void
}

/**
 * Joins `port` to the channel the hub opens for `principal`'s declaration, or undefined when the declaration is not installed. `strike` hears a page that sent what its surface cannot (the
 * page is then ended by whoever owns it); the channel's own rate limits and bounds hold as for the declaration's page.
 */
export function connectGuiChannel (hub: Pick<ChannelHub, 'openGui'>, principal: Principal, port: GuiPort, strike: (reason: string) => void): GuiConnection | undefined {
  const channel = hub.openGui(principal, { send: port.post, strike })
  if (channel === undefined) return undefined
  let closed = false
  port.onMessage((data) => {
    if (closed) return
    const type = typeof data === 'object' && data !== null ? (data as { type?: unknown }).type : undefined
    if (!PAGE_MESSAGES.has(type)) {
      strike('a package page sent a message its surface does not have')
      return
    }
    channel.receive(data)
  })
  return {
    close: () => {
      if (closed) return
      closed = true
      channel.close()
      port.close()
    }
  }
}
