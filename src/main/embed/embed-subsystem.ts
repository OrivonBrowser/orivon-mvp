// Registers ADR-0039's embed host into the running app, and answers the
// one channel a shown page's preload asks on: which script its app set.

import { ipcMain, webContents } from 'electron'
import type { Session, WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { EMBED_SCRIPT_CHANNEL } from '../channels.js'
import { createFoundDomainJudge } from '../route/found-domain-fence.js'
import { foundDomainReading } from '../route/found-domain-reading.js'
import { createGuestRoutes } from '../route/guest-routes.js'
import { onTabRoutesMoved } from '../route/tab-tunnel.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { installEmbedHost } from './embed-host.js'
import type { EmbedHost, EmbedRoute } from './embed-host.js'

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

/** The pages an origin shows leave by the way it does: an app's with its other sessions, a website's moved whenever its way may have changed. */
function embedRouteOf ({ hub, controller }: NonNullable<SubsystemContext['routes']>): EmbedRoute {
  const guests = createGuestRoutes<Session>({
    identityOf: hub.guestIdentityOf,
    isApp: hub.isApp,
    point: controller.prepareGuest,
    pagesIn: (session) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.session === session)
  })
  onTabRoutesMoved(guests.moved)
  hub.onChange(guests.moved)
  return { isRouted: (appOrigin) => hub.routeFor(appOrigin) !== undefined, follow: guests.follow, askRouteOf: controller.askRouteOf }
}

export const embedSubsystem: Subsystem = {
  name: 'embed',
  afterReady: (ctx: SubsystemContext) => {
    if (ctx.broker === undefined) throw new Error('embed subsystem requires ctx.broker -- check its position in subsystems.ts')
    const broker = ctx.broker
    const routes = ctx.routes
    // Read per request: a shown page's name is resolved here, unless the app is routed and its proxy resolves it.
    // A name under a found domain is cancelled here unless the embed session goes through that domain's carrier, as the fence of every other session judges it; without the routes the host refuses every such name.
    const foundNameFence = routes === undefined ? undefined : createFoundDomainJudge<Session>(foundDomainReading(routes)).refuses
    const host = installEmbedHost(broker, undefined, routes === undefined ? undefined : embedRouteOf(routes), foundNameFence)
    ipcMain.on(EMBED_SCRIPT_CHANNEL, (event) => {
      event.returnValue = embedScriptReply(host, broker, event.sender as WebContents)
    })
  }
}
