// A page that shows sites as an integration rather than as the origin of its address: the page of an installed package, drawn in the session of the declaration it names (`PackageInfo.guiHost`).
// Its address is the offering site's, and an integration is never that site, so the browser records here whose `web.embed` grant such a page shows sites under. Every other page is its origin.
import type { WebContents } from 'electron'
import { integrationOfHost } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { originFromSenderFrame } from '../../broker/policy/origin.js'

const holders = new WeakMap<object, Principal>()

/** Records that what `contents` shows is shown under the grants of the integration `principal`. Called by main before the page loads, for a view that stays at that integration's own files. */
export function showsSitesAs (contents: Pick<WebContents, 'id'>, principal: Principal): void {
  holders.set(contents, principal)
}

/**
 * Whose grant the pages `embedder` shows are judged by: the integration recorded for it while its document is the offering site's, else the origin of its top frame. Never read from anything the
 * page sent. As for a broker call, a document whose origin is not the one its address names (a sandboxed upload) is nobody.
 */
export function embedderKey (embedder: Pick<WebContents, 'mainFrame'>): string | null {
  const origin = originFromSenderFrame(embedder.mainFrame)
  const holder = holders.get(embedder)
  if (holder === undefined) return origin
  return origin !== null && integrationOfHost(holder)?.origin === origin ? holder : null
}
