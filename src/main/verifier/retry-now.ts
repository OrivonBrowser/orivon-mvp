// What makes everything a verified page needs try again at once, instead of when its own wait ends: the computer is back online, or a
// proxy that asked for a sign-in has been given one. Also keeps the host told that a proxy asks, which its error pages then say.

import { webContents } from 'electron'
import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import { openedByPerson } from '../auth/person-opened.js'
import { onProxyAnswersChanged, onProxyAsks, onProxySignedIn, proxySignIns } from '../auth/proxy-sign-in-state.js'
import { onSystemProxyMoved } from '../route/system-ways.js'
import { onNetworkReturn } from './ethereum-signals.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'
import { waitingPages } from './waiting-pages.js'

export interface RetryDeps {
  readonly host: { readonly send: (message: ToHost) => unknown }
  readonly renewal: { readonly networkReturned: () => void, readonly proxyAnswers: () => void }
  readonly nodes: ReadonlyArray<Pick<LocalNodeSubsystem, 'reconsider' | 'signInsChanged'>>
}

/** Set by `retryWhenPossible`; before that there is nothing to try again. */
let retry: () => void = () => {}

export function retryWhenPossible ({ host, renewal, nodes }: RetryDeps): void {
  retry = () => {
    // A node that stopped for want of a sign-in is not refused from memory, and the checkpoint is not waited for as after a server's failure.
    for (const node of nodes) node.reconsider()
    renewal.proxyAnswers()
    host.send({ type: 'network-back' })
  }
  onNetworkReturn(() => {
    renewal.networkReturned()
    host.send({ type: 'network-back' })
  })
  onProxyAnswersChanged(() => { for (const node of nodes) node.signInsChanged() })
  onProxyAsks((asks) => { host.send({ type: 'proxy-asks', asks }) })
  onProxySignedIn(() => {
    retry()
    waitingPages.reloadFailed()
  })
  // The proxy a sheet is up for is the same one when a read only says what its settings are.
  onSystemProxyMoved((settled) => { if (!settled) proxySignIns.proxyMoved() })
}

/** A page of the verifier's loads in this tab. If a proxy refused what such a page needs, that is asked for again now, while there is a tab to ask over. */
export function pageAsked (contentsId: number | undefined): void {
  const contents = contentsId === undefined ? undefined : webContents.fromId(contentsId)
  if (contents !== undefined) waitingPages.requested(contents)
  if (proxySignIns.pageLoading(contents !== undefined && openedByPerson(contents))) retry()
}
