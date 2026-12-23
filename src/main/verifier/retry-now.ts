// What makes everything a verified page needs try again at once, instead of when its own wait ends: the computer is back online, or a
// proxy that asked for a sign-in has been given one. Also keeps the host told that a proxy asks, which its error pages then say.

import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import { onProxyAsks, onProxySignedIn, proxySignIns } from '../auth/proxy-sign-in-state.js'
import { onSystemProxyMoved } from '../route/system-ways.js'
import { onNetworkReturn } from './ethereum-signals.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'
import { waitingPages } from './waiting-pages.js'

export interface RetryDeps {
  readonly host: { readonly send: (message: ToHost) => unknown }
  readonly renewal: { readonly networkReturned: () => void }
  readonly nodes: Iterable<Pick<LocalNodeSubsystem, 'reconsider'>>
}

/** Set by `retryWhenPossible`; before that there is nothing to try again. */
let retry: () => void = () => {}

export function retryWhenPossible ({ host, renewal, nodes }: RetryDeps): void {
  const again = (): void => {
    renewal.networkReturned()
    host.send({ type: 'network-back' })
  }
  retry = () => {
    // A node that stopped for want of a sign-in is not refused from memory.
    for (const node of nodes) node.reconsider()
    again()
  }
  onNetworkReturn(again)
  onProxyAsks((asks) => { host.send({ type: 'proxy-asks', asks }) })
  onProxySignedIn(() => {
    retry()
    waitingPages.reloadFailed()
  })
  onSystemProxyMoved(() => { proxySignIns.proxyMoved() })
}

/** A person opened a page of the verifier's in this tab, or loaded it again: a proxy they turned away may ask once more, so what waits for it asks now. */
export function pageAsked (contentsId: number | undefined): void {
  waitingPages.requested(contentsId)
  if (proxySignIns.pageOpened()) retry()
}
