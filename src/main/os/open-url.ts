// A link clicked in another program reaches a running macOS app as an `open-url` event, never on its command line.
// It joins the queue a second launch's addresses join, so one rule decides what may be opened.
import { urlsFromArgv } from '../launch/launch-context.js'
import { openableOrivonLink, openableSchemeLink } from '../launch/orivon-link.js'

export interface OpenUrlEvent {
  preventDefault: () => void
}

/**
 * The address the link queued opens: an http or https one, a link of a scheme an integration serves (the computer hands those over once the person
 * made Orivon its app for the scheme), or an `orivon:open` link that names a `.eth` name or the address of such a scheme. Any other scheme is
 * dropped, as it is on a command line.
 */
function addressesOf (url: string): string[] {
  const urls = urlsFromArgv([url])
  if (urls.length > 0) return urls
  const served = openableSchemeLink(url) ?? openableOrivonLink(url)?.url
  return served === undefined ? [] : [served]
}

/**
 * Claims the event and queues the link unread: `queue` calls `read` once the browser can tell which schemes are served, which a link that arrives
 * while the browser starts may not yet. A flavour an `orivon:` link carries that is readable now goes to `flavoured` at once.
 */
export function handleOpenUrl (event: OpenUrlEvent, url: string, queue: (read: () => string[]) => void, flavoured: (flavour: string) => void = () => {}): void {
  event.preventDefault()
  const flavour = openableOrivonLink(url)?.flavour
  if (flavour !== undefined) flavoured(flavour)
  queue(() => addressesOf(url))
}
