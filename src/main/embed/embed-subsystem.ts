// Registers ADR-0039's embed host into the running app, and answers the
// one channel a shown page's preload asks on: which script its app set.

import { ipcMain } from 'electron'
import type { Session, WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { principalKind } from '../../broker/policy/principal.js'
import { EMBED_SCRIPT_CHANNEL } from '../channels.js'
import { createFoundDomainJudge } from '../route/found-domain-fence.js'
import { foundDomainReading } from '../route/found-domain-reading.js'
import { joinProfile } from '../route/profile-guests.js'
import { integrationRuns } from '../integration-host/integration-off.js'
import { wayForWork } from '../sessions/page-way.js'
import type { PageWay } from '../route/route-state.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { installEmbedHost } from './embed-host.js'
import type { EmbedHost } from './embed-host.js'

/** What `EMBED_SCRIPT_CHANNEL` answers: the script, or null for a guest with none to run. */
export type EmbedScriptReply = { readonly source: string } | null

/** What the reply needs from the sender -- structural, so a test double never needs the real `WebContents`. */
export interface EmbedScriptSender {
  readonly id: number
  getType(): string
}

/**
 * The script for the guest `sender` is, or null. Decided from the sender's
 * own identity alone: it must be a webview guest the host adopted, and its
 * app must still hold the grant (`scriptSync` answers undefined otherwise).
 * Nothing in the request is read.
 */
export function embedScriptReply (host: EmbedHost, broker: Broker, sender: EmbedScriptSender): EmbedScriptReply {
  if (sender.getType() !== 'webview') return null
  const appOrigin = host.ownerOf(sender.id)
  if (appOrigin === undefined) return null
  const source = broker.embed.scriptSync(appOrigin)
  return source === undefined ? null : { source }
}

/**
 * The way of the pages `key` shows. An integration's leave as its own host's requests do (`RouteHub.hostKindOf`); where those would leave directly, `own` keeps them on the way of the
 * browser, so a page a tunnel shows is never sent around a tunnel the person put the whole browser on. One that is switched off (`runs`) shows nothing. A site's leave as the page that shows
 * them does (`ofPage`).
 */
export function shownWay (key: string, runs: (principal: string) => boolean, hostKindOf: (principal: string) => string | undefined, ofPage: () => PageWay): PageWay {
  if (principalKind(key) !== 'integration') return ofPage()
  return runs(key) ? hostKindOf(key) ?? 'own' : 'unknown'
}

export const embedSubsystem: Subsystem = {
  name: 'embed',
  afterReady: (ctx: SubsystemContext) => {
    if (ctx.broker === undefined) throw new Error('embed subsystem requires ctx.broker -- check its position in subsystems.ts')
    const broker = ctx.broker
    const routes = ctx.routes
    // A name under a found domain is cancelled here unless the embed session goes through that domain's carrier, as the fence of every other session judges it; without the routes the host refuses every such name.
    const foundNameFence = routes === undefined ? undefined : createFoundDomainJudge<Session>(foundDomainReading(routes)).refuses
    // An agent draws no page of a package, so the agents' switch is not asked.
    const runs = (principal: string): boolean => integrationRuns(ctx.integrations?.entries() ?? [], principal, false)
    const host = installEmbedHost(broker, undefined, routes === undefined ? undefined : {
      // Read per request: a shown page's name is resolved here, unless the app is routed and its proxy resolves it.
      isRouted: (appOrigin) => routes.hub.isRouted(appOrigin),
      wayOf: (embedder, appOrigin) => shownWay(appOrigin, runs, routes.hub.hostKindOf, () => wayForWork(ctx, embedder, appOrigin)),
      join: async (tunnel, embedSession) => { await joinProfile(routes.controller, tunnel, embedSession) },
      askRouteOf: routes.controller.askRouteOf
    }, foundNameFence)
    ipcMain.on(EMBED_SCRIPT_CHANNEL, (event) => {
      event.returnValue = embedScriptReply(host, broker, event.sender as WebContents)
    })
  }
}
