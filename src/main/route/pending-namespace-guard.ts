// A namespace an installed resolver claims but Chromium was not told to send to the verifier at launch is pending: Chromium reads
// its resolver rules once, so a name under it would be looked up in DNS and, in a tunnel, sent on to the exit, until the next
// start. Every request for such a name is cancelled before any lookup, in every session, and the sheet over the tab says to
// restart. Pure: no `electron`, the sessions are handed in.

import type { ProtocolAddresses } from '../../protocols/address.js'
import type { WebRequestOwner, WebRequestHandlerHandle } from '../sessions/web-request-owner.js'

/** Where a pending guard runs among a session's `onBeforeRequest` handlers: with the onion guard, after the main-frame guard (-2) and the hold on a session not yet pointed (-1). */
export const PENDING_GUARD_ORDER = 0

/** The schemes a page reaches a host over. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** A name with its root dot, which Chromium's `MAP *.suffix` rule does not match, is the name all the same to a resolver. */
const withoutRootDot = (host: string): string => host.replace(/\.+$/, '')

/** Whether `host` is one the verifier serves or is to serve (mapped or claimed), under either spelling: no tunnel carries it and no fetch is made for it. */
export function heldHost (host: string, table: Pick<ProtocolAddresses, 'claimedByVerifier'>): boolean {
  return table.claimedByVerifier(withoutRootDot(host))
}

/** The namespace (`.orv`) a request for `url` is held for, or undefined when the request is for no pending name: a mapped name goes to the verifier, an unclaimed one is any other host's. */
export function pendingNamespaceOf (url: string, table: Pick<ProtocolAddresses, 'claimedByVerifier' | 'routesToVerifier'>): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (!SCHEMES.includes(parsed.protocol.slice(0, -1))) return undefined
  const host = withoutRootDot(parsed.hostname)
  if (!table.claimedByVerifier(host) || table.routesToVerifier(host)) return undefined
  return host.slice(host.lastIndexOf('.'))
}

/** The match patterns of the requests for `namespaces` (`.orv`): each scheme, with and without the root dot, which a match pattern takes for a host of its own. */
export function pendingFilterUrls (namespaces: readonly string[]): string[] {
  return namespaces.flatMap((namespace) => SCHEMES.flatMap((scheme) => [`${scheme}://*${namespace}/*`, `${scheme}://*${namespace}./*`]))
}

/** What the sheet over a tab needs to tell a held name from any other cancelled load. */
export interface PendingRefusals {
  /** Remembers that the main-frame load of `url` in the web contents `contentsId` was held for `namespace`; a request that belongs to no web contents is not remembered. */
  readonly note: (contentsId: number | undefined, url: string, namespace: string) => void
  /** The namespace the load that failed at `url` in `contentsId` was held for, once per refusal; undefined for any other load. */
  readonly claims: (contentsId: number, url: string) => string | undefined
}

/** The newest refusal of each of at most `limit` web contents: a tab that is gone leaves one behind, and the oldest goes first. */
export function createPendingRefusals (limit = 64): PendingRefusals {
  const refused = new Map<number, { readonly url: string, readonly namespace: string }>()
  return {
    note (contentsId, url, namespace) {
      if (contentsId === undefined) return
      refused.delete(contentsId)
      refused.set(contentsId, { url, namespace })
      while (refused.size > limit) refused.delete(refused.keys().next().value as number)
    },
    claims (contentsId, url) {
      const held = refused.get(contentsId)
      if (held?.url !== url) return undefined
      refused.delete(contentsId)
      return held.namespace
    }
  }
}

/** The refusals of this run, shared by the guard on every session and the sheet. */
export const pendingRefusals: PendingRefusals = createPendingRefusals()

/** What the guard reads of the address table. */
export type PendingTable = Pick<ProtocolAddresses, 'claimedByVerifier' | 'routesToVerifier' | 'pendingNamespaces' | 'onClaimsChanged'>

export interface PendingGuard<Target extends object> {
  /** Guards `target` for the namespaces pending now and for each change after; a session already attached is left as it is. */
  readonly attach: (target: Target) => void
  /** Starts following the claim: every attached session is fitted again when the pending namespaces change. Returns how to stop. */
  readonly follow: () => () => void
}

interface Fitted {
  readonly key: string
  readonly handle: WebRequestHandlerHandle | undefined
}

/**
 * The handler that cancels a pending name, on each session attached to it, through that session's web-request owner. The
 * handler's filter names the pending namespaces and nothing else, so a request for any other host costs no round trip through
 * the main process; when the pending namespaces change, a session is fitted again: the new handler is put in before the old one
 * is taken out, so no request meets the session with neither.
 */
export function createPendingGuard<Target extends object> (table: PendingTable, ownerOf: (target: Target) => Pick<WebRequestOwner, 'onBeforeRequest'>, refusals: PendingRefusals): PendingGuard<Target> {
  const fitted = new WeakMap<Target, Fitted>()
  const attached = new Set<WeakRef<Target>>()

  const fit = (target: Target): void => {
    const namespaces = table.pendingNamespaces()
    const key = namespaces.join(',')
    const before = fitted.get(target)
    if (before !== undefined && before.key === key) return
    const handle = namespaces.length === 0
      ? undefined
      : ownerOf(target).onBeforeRequest(PENDING_GUARD_ORDER, { urls: pendingFilterUrls(namespaces) }, (url) => pendingNamespaceOf(url, table) !== undefined, (details, current) => {
        const namespace = pendingNamespaceOf(details.url, table)
        if (namespace === undefined) return current
        if (details.resourceType === 'mainFrame') refusals.note(details.webContentsId, details.url, namespace)
        return { cancel: true }
      })
    fitted.set(target, { key, handle })
    before?.handle?.remove()
  }

  return {
    attach (target) {
      if (fitted.has(target)) return
      attached.add(new WeakRef(target))
      fit(target)
    },
    follow () {
      return table.onClaimsChanged(() => {
        for (const ref of [...attached]) {
          const target = ref.deref()
          if (target === undefined) attached.delete(ref)
          else fit(target)
        }
      })
    }
  }
}
