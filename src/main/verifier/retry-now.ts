// What makes a verified page try again at once when a proxy that asked for a sign-in has been given one, or when a node that was
// starting is up, instead of when its own wait ends. Also keeps the host told that a proxy asks, which its error pages then say. The
// computer coming back online needs nothing here: the pages that fetch hear of it themselves.

import { webContents } from 'electron'
import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import { openedByPerson } from '../auth/person-opened.js'
import { onProxyAsks, onProxySignedIn, proxySignIns } from '../auth/proxy-sign-in-state.js'
import { noteProxySignIn } from '../integration-host/pages-asked.js'
import { onSystemProxyMoved } from '../route/system-ways.js'
import { onNodeUp } from './node-signals.js'
import { waitingPages } from './waiting-pages.js'

export interface RetryDeps {
  readonly host: { readonly send: (message: ToHost) => unknown }
}

export function retryWhenPossible ({ host }: RetryDeps): void {
  onProxyAsks((asks) => { host.send({ type: 'proxy-asks', asks }) })
  onProxySignedIn(() => {
    noteProxySignIn()
    waitingPages.reloadFailed()
  })
  onNodeUp((since) => { waitingPages.nodeUp(since) })
  // The proxy a sheet is up for is the same one when a read only says what its settings are.
  onSystemProxyMoved((settled) => { if (!settled) proxySignIns.proxyMoved() })
}

/** A page of the verifier's loads in this tab. If a proxy refused what such a page needs, that is asked for again now, while there is a tab to ask over. */
export function pageAsked (contentsId: number | undefined): void {
  const contents = contentsId === undefined ? undefined : webContents.fromId(contentsId)
  if (contents !== undefined) waitingPages.requested(contents)
  if (proxySignIns.pageLoading(contents !== undefined && openedByPerson(contents))) noteProxySignIn()
}
