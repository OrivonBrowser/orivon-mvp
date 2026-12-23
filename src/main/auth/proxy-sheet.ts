// The sign-in sheet for a proxy, over one tab: the same sheet, limits and queue a site's sign-in has. It says whether the person
// turned it away or the sheet went with its tab, which is not an answer. Pure over its dependencies.

import type { WebContents } from 'electron'
import type { requestSlot, SlotCloseReason } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { AUTH_SHEET_OVERLAY } from './auth-names.js'
import type { AuthChallenges, Credentials } from './auth-queue.js'
import type { ProxyServer } from './proxy-sign-ins.js'

export interface ProxyTab { readonly window: ShellWindow, readonly tabId: string, readonly contents: WebContents }

export interface ProxySheetDeps {
  readonly challenges: AuthChallenges
  readonly ask: typeof requestSlot
  /** Changes when the tab starts a new main-frame navigation. */
  readonly loadOf: (contents: WebContents) => number
}

/** The ways a sheet ends that say nothing of what the person wants. */
const WENT: ReadonlySet<SlotCloseReason> = new Set(['navigation', 'tab-closed', 'window-closed', 'queue-full'])

export function raiseProxySheet (deps: ProxySheetDeps, tab: ProxyTab, server: ProxyServer, first: boolean, username: string, done: (answer: Credentials | null | undefined) => void): () => void {
  const { window, tabId, contents } = tab
  let went = false
  let raised = false
  const challenge = deps.challenges.add({
    owner: window,
    tabId,
    load: deps.loadOf(contents),
    server: { scheme: server.transport, host: server.host, port: server.port, isProxy: true, realm: server.realm },
    first,
    insecure: false,
    mismatch: false,
    lastUsername: username,
    unanswered: () => { went = true }
    // A tab that had its sheets for this load gets none, which is not the person's word either.
  }, (answer) => { done(went || !raised ? undefined : answer) }, () => { slot?.cancel() })
  if (challenge === null) return () => {}
  raised = true
  const slot = deps.ask({
    window,
    tabId,
    slot: 'center',
    overlay: AUTH_SHEET_OVERLAY,
    payload: { id: challenge.id },
    closed: (reason) => {
      went ||= WENT.has(reason)
      if (went) deps.challenges.withdraw(challenge.id)
      else deps.challenges.cancel(challenge.id)
    }
  })
  return () => {
    went = true
    slot.cancel()
  }
}
