// A page that shows sites as an integration rather than as the origin of its address: the page of an installed package, drawn in the session of the declaration it names (`PackageInfo.guiHost`).
// Its address is the offering site's, and an integration is never that site, so the browser records here whose `web.embed` grant such a page shows sites under. Every other page is its origin.
import type { WebContents } from 'electron'
import { integrationOfHost } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { originFromSenderFrame } from '../../broker/policy/origin.js'

interface Holder {
  readonly principal: Principal
  readonly tab: WebContents
}

const holders = new WeakMap<object, Holder>()

/**
 * Records that what `contents` shows is shown under the grants of the integration `principal`, over the tab `tab`. Called by main before the page loads, for a view that stays at that
 * integration's own files.
 */
export function showsSitesAs (contents: Pick<WebContents, 'id'>, principal: Principal, tab: WebContents): void {
  holders.set(contents, { principal, tab })
}

/** The tab a question of a page `embedder` shows is asked in: the one it is drawn over, or itself when it is a tab. */
export function askingTab (embedder: WebContents): WebContents {
  return holders.get(embedder)?.tab ?? embedder
}

/**
 * Whose grant the pages `embedder` shows are judged by: the integration recorded for it while its document is the offering site's, else the origin of its top frame. Never read from anything the
 * page sent. As for a broker call, a document whose origin is not the one its address names (a sandboxed upload) is nobody.
 */
export function embedderKey (embedder: Pick<WebContents, 'mainFrame'>): string | null {
  const origin = originFromSenderFrame(embedder.mainFrame)
  const holder = holders.get(embedder)
  if (holder === undefined) return origin
  return origin !== null && integrationOfHost(holder.principal)?.origin === origin ? holder.principal : null
}
