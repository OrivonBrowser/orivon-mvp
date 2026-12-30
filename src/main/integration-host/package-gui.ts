// The page of an installed package, drawn under the package page's header: the integration's own page from the bundle its site pinned, in the sealed session of one of that site's hosts, as a view laid
// over the tab that asked. The tab says only where its body is (`reportedRect`) and which package it is, and it is the tab's address that names the package: the page cannot ask for another's. The view is
// kept inside the tab's area and stacked directly above the tab's page, so the question panel and the sheets, which sit above the pages, stay above it, and it goes off the window while the tab is not in front.
// It ends when the tab navigates or closes, when the package stops holding that page, and when its own renderer dies. It has no preload unless its package names the declaration that draws it (below), and no more than the integration has: its grants are the integration's.
// A package that names the declaration drawing its page (`PackageInfo.guiHost`) gives the page that declaration's `use` over a port only the page's preload holds (`package-gui-channel.ts`): the page's calls are the declaration's.
// A link the person presses on such a page opens a tab, as far as that declaration's grants cover it (`package-gui-links.ts`).
// A package whose page is one of its dashboard integrations (`packageGuiOf`'s `dashboard`) is no view over the tab: it runs as its site, so the browser opens it as a tab of its own, in the session its
// dashboard rows have, where it asks and the person answers as in any tab of a site.
import { onDocumentReplaced } from '../../broker/transport/page-leaving.js'
import { join } from 'node:path'
import { MessageChannelMain, session as electronSession } from 'electron'
import type { BaseWindow, View, WebContents } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import { INTEGRATION_GUI_PORT_CHANNEL, INTEGRATION_GUI_URL_ARGUMENT } from '../channels.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { PackageNames } from '../integrations/package-names.js'
import type { DashboardService } from '../newtab/dashboard-service.js'
import { guiNameOf } from '../pages/internal-pages.js'
import { attachShown } from '../shell/attach-view.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import type { ChannelHub } from './channel-hub.js'
import { hostPartition } from './host-partition.js'
import type { AcquireResult } from './host-pool.js'
import type { TunnelOf } from './host-session.js'
import { showsSitesAs } from '../embed/embed-holder.js'
import { holdPanelOpen } from './panel-open.js'
import type { PanelRect } from './panel-rect.js'
import { connectGuiChannel } from './package-gui-channel.js'
import type { GuiConnection } from './package-gui-channel.js'
import { openPressedLinks } from './package-gui-links.js'
import type { PageLinkGrants } from './package-gui-links.js'
import { packageGuiOf, registeredGuiOf } from './package-gui-page.js'
import type { BundleHolds, GuiDashboard, GuiRefusal, PackageGuiPage } from './package-gui-page.js'
import { placeInArea } from './package-gui-place.js'
import { createPanelView } from './panel-view.js'
import type { PanelView } from './panel-view.js'

/** A page that moves, resizes or changes tab settles within this long; the check below catches what no event announced. */
const BACKSTOP_MS = 500

/** Read at each opening of a package's page: what opens the channel of the host that draws it, or nothing while the channels are not published. */
export type PackageGuiChannels = () => Pick<ChannelHub, 'openGui'> | undefined

export interface PackageGuiDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'holdsUnreadable' | 'onChange' | 'privateSession'>
  /** Read at each call: the names are published after the pages start. */
  readonly names: () => Pick<PackageNames, 'of' | 'list'>
  readonly windows: Pick<WindowRegistry, 'findTab'>
  /** Whether the bundle kept for a site holds a file: a package's page is drawn only from a bundle that has it. */
  readonly holds: BundleHolds
  /** Read at each call: the dashboard is published after the pages start. Makes the session of a package's page ready when the page is a dashboard integration. */
  readonly dashboard: () => Pick<DashboardService, 'pageOf'> | undefined
  /** Starts the host of an installed integration, or finds it live. */
  readonly start: (principal: Principal) => Promise<AcquireResult>
  readonly tunnelOf: TunnelOf
  /** Told when a page that was shown ended without the tab asking: its renderer died or its package changed. */
  readonly stopped: (owner: WebContents) => void
  /** Told the name of the package whose page just opened. */
  readonly opened?: (name: string) => void
  /** Read at each opening: the channels of the hosts are published after the pages start. A package that names its drawing declaration is shown only where this answers. */
  readonly channels?: PackageGuiChannels
  /** What a link pressed on a page may open and return to. Without it a page opens nothing. */
  readonly links?: PageLinkGrants
  /** Whether the declaration that draws a page is granted `web.embed` now, read at each opening. Without it a page shows no site. */
  readonly showsSites?: (principal: Principal) => boolean
}

export type PackageGuiReply =
  /** `view` is the id of the owner's page, which `stopped` names. */
  | { readonly ok: true, readonly view: number }
  /** `in-its-own-tab`: the page is a dashboard integration, which the browser opened as a tab and no view over this one draws. */
  | { readonly ok: false, readonly reason: GuiRefusal | 'failed' | 'stopped' | 'in-its-own-tab' }
  /** `off`: no host started because the declaration that draws the page is turned off; `detail` is its name, as its manifest gives it, so the tab can say which to turn on. */
  | { readonly ok: false, readonly reason: 'off', readonly detail: string }

export interface PackageGuiHost {
  /** Shows the page of the package the owner's address names with its body at `rect` (the owner's own pixels), or moves it there. */
  place: (owner: WebContents, rect: PanelRect) => Promise<PackageGuiReply>
  /** Takes the page away. */
  hide: (owner: WebContents) => void
  /** Ends every page. */
  dispose: () => void
}

interface Shown {
  readonly owner: WebContents
  readonly name: string
  readonly page: PackageGuiPage
  rect: PanelRect
  panel: PanelView | undefined
  /** The parent the view is in now, when it is. */
  parent: View | undefined
  /** False once the page ended: whatever was waiting on it lets it go. */
  live: boolean
  /** Lets the host go that the page keeps in use; undefined until the page opened. */
  release: (() => void) | undefined
  unwatch: Array<() => void>
  pending: ReturnType<typeof setTimeout> | undefined
  window: BaseWindow | undefined
  stopWindow: (() => void) | undefined
  /** The host whose session the page runs in; undefined until the page opened. */
  hostOf: Principal | undefined
  /** The page's calling channel, when its package names the declaration that draws it; ended with the page. */
  connection: GuiConnection | undefined
}

export function createPackageGui (deps: PackageGuiDeps): PackageGuiHost {
  const shown = new Map<WebContents, Shown>()
  /** The owners whose page stopped by itself: they are told so until they hide it or navigate. */
  const stoppedOwners = new WeakSet<WebContents>()
  let backstop: ReturnType<typeof setInterval> | undefined
  /** The tab each package page opened a dashboard page in, so a page that reports its place again does not open another while that one lives. */
  const openedIn = new WeakMap<WebContents, WebContents>()
  const opening = new WeakSet<WebContents>()

  function detach (entry: Shown): void {
    const view = entry.panel?.view
    const parent = entry.parent
    entry.parent = undefined
    if (view === undefined || parent === undefined) return
    try {
      parent.removeChildView(view)
    } catch {
      // The window closed with the view in it: there is nothing left to take it out of.
    }
  }

  function end (entry: Shown, byItself: boolean): void {
    if (!entry.live) return
    entry.live = false
    if (shown.get(entry.owner) === entry) shown.delete(entry.owner)
    clearTimeout(entry.pending)
    entry.stopWindow?.()
    entry.connection?.close()
    for (const stop of entry.unwatch) stop()
    // The view leaves the window first: the panel's own end takes out only what it put there.
    detach(entry)
    entry.panel?.close()
    entry.release?.()
    if (shown.size === 0 && backstop !== undefined) {
      clearInterval(backstop)
      backstop = undefined
    }
    if (byItself && !entry.owner.isDestroyed()) {
      const { owner } = entry
      stoppedOwners.add(owner)
      owner.once('did-navigate', () => { stoppedOwners.delete(owner) })
      deps.stopped(owner)
    }
  }

  /** Puts the page where it belongs: above its tab's page, inside the tab's area, or off the window while the tab is not in front. */
  function sync (entry: Shown): void {
    const panel = entry.panel
    if (!entry.live || panel === undefined) return
    if (entry.owner.isDestroyed()) { end(entry, false); return }
    const found = deps.windows.findTab(entry.owner)
    if (found === null) { end(entry, false); return }
    follow(entry, found.window.window, (listener) => found.window.tabs.onStateChange(listener))
    const tabView = found.window.tabs.record(found.tabId)?.view
    const parent = found.window.window.contentView
    const area = tabView !== undefined && parent.children.includes(tabView) && tabView.getVisible() ? tabView.getBounds() : null
    const target = area === null ? null : placeInArea(entry.rect, area, entry.owner.getZoomFactor())
    if (tabView === undefined || target === null) { detach(entry); return }
    panel.view.setBounds(target)
    const slot = parent.children.indexOf(tabView) + 1
    if (parent.children[slot] !== panel.view) {
      detach(entry)
      // Whatever is on screen over this place (the question panel, a popover) is shown again, which a view put below a page that is drawn needs.
      attachShown(parent, panel.view, slot, parent.children.slice(slot))
      entry.parent = parent
    }
  }

  function syncSoon (entry: Shown): void {
    if (entry.pending !== undefined) return
    entry.pending = setTimeout(() => {
      entry.pending = undefined
      sync(entry)
    }, 0)
  }

  /** Listens for what moves the owner's area: its window's tabs and size. Done again when the tab moves to another window. */
  function follow (entry: Shown, base: BaseWindow, onStateChange: (listener: () => void) => () => void): void {
    if (entry.window === base) return
    entry.stopWindow?.()
    entry.window = base
    const change = (): void => { syncSoon(entry) }
    const stopTabs = onStateChange(change)
    base.on('resize', change)
    entry.stopWindow = () => {
      stopTabs()
      if (!base.isDestroyed()) base.off('resize', change)
    }
  }

  /** Whether the page the entry draws is still the one its package holds: the package was removed, its page changed or its hosts went. */
  function stillHeld (entry: Shown): boolean {
    const now = registeredGuiOf(deps.integrations, deps.names(), entry.name)
    return !('refusal' in now) && now.url === entry.page.url && (entry.hostOf === undefined || now.hosts.some((host) => host.principal === entry.hostOf))
  }

  function watch (entry: Shown): void {
    const { owner } = entry
    // A new page in the tab ends what the old one drew once it commits; a move inside the page does not fire this event.
    const left = (): void => { end(entry, false) }
    const unwatch = onDocumentReplaced(owner, left)
    owner.once('destroyed', left)
    entry.unwatch.push(() => { unwatch(); owner.off('destroyed', left) })
    entry.unwatch.push(deps.integrations.onChange(() => { if (!stillHeld(entry)) end(entry, true) }))
    backstop ??= setInterval(() => { for (const each of shown.values()) sync(each) }, BACKSTOP_MS)
    backstop.unref()
  }

  async function open (entry: Shown): Promise<PackageGuiReply> {
    for (const host of entry.page.hosts) {
      const started = await deps.start(host.principal)
      if (!entry.live) return { ok: false, reason: 'stopped' }
      if (!started.ok) continue
      const partition = hostPartition(entry.page.origin, host.declarationId)
      if (partition === null) continue
      const release = holdPanelOpen(host.principal)
      try {
        const channels = entry.page.calls ? deps.channels?.() : undefined
        if (entry.page.calls && channels === undefined) {
          release()
          continue
        }
        const panel = await createPanelView({
          // The session the host runs in: the same partition, so the page and the host share storage and a BroadcastChannel.
          session: electronSession.fromPartition(partition, { cache: false }),
          tunnelOf: deps.tunnelOf,
          url: entry.page.url,
          parent: windowOf(entry),
          stackedByOwner: true,
          placement: () => null,
          // Only a page that acts as its drawing declaration has a grant to show sites under.
          showsSites: channels !== undefined && deps.showsSites?.(host.principal) === true,
          ...(channels === undefined ? {} : { preload: { path: join(import.meta.dirname, '../preload/integration-gui.js'), arguments: [`${INTEGRATION_GUI_URL_ARGUMENT}${entry.page.url}`], beforeLoad: (contents: WebContents) => {
            showsSitesAs(contents, host.principal, entry.owner)
            callingSurface(entry, contents, channels, host.principal)
            if (deps.links !== undefined) openPressedLinks(contents, host.principal, deps.links, (url) => deps.windows.findTab(entry.owner)?.window.tabs.openTrusted(url)?.[1])
          } } }),
          onClosed: (reason) => { if (reason !== 'closed') end(entry, true) }
        })
        if (!entry.live) {
          panel.close()
          release()
          return { ok: false, reason: 'stopped' }
        }
        entry.panel = panel
        entry.release = release
        entry.hostOf = host.principal
        sync(entry)
        deps.opened?.(entry.name)
        return { ok: true, view: entry.owner.id }
      } catch (error) {
        release()
        console.error('[orivon][integration-host] the page of a package did not open:', error)
      }
    }
    const off = entry.live ? entry.page.hosts.find((host) => host.off) : undefined
    const reason = entry.live ? 'failed' : 'stopped'
    // A page that did not open leaves nothing held, so the next place the tab reports tries again.
    end(entry, false)
    return off === undefined ? { ok: false, reason } : { ok: false, reason: 'off', detail: off.name }
  }

  /** Hands the page the one end of its calling channel once its preload says the surface stands, and only while the page is the document the browser opened. */
  function callingSurface (entry: Shown, contents: WebContents, channels: Pick<ChannelHub, 'openGui'>, principal: Principal): void {
    contents.ipc.once(INTEGRATION_GUI_PORT_CHANNEL, (event) => {
      if (!entry.live || contents.isDestroyed() || event.senderFrame !== contents.mainFrame || contents.getURL() !== entry.page.url) return
      const { port1, port2 } = new MessageChannelMain()
      const connection = connectGuiChannel(channels, principal, {
        post: (message) => { port2.postMessage(message) },
        onMessage: (listener) => { port2.on('message', (message) => { listener(message.data) }); port2.start() },
        close: () => { port2.close() }
      }, (reason) => {
        console.error(`[orivon][integration-host] the page of a package was ended: ${reason}`)
        end(entry, true)
      })
      if (connection === undefined) {
        // The broker or the router is not up yet: the page is ended, so the tab says so and a reopening tries again, where its calls would wait out their longest deadline.
        port2.close()
        end(entry, true)
        return
      }
      entry.connection = connection
      contents.postMessage(INTEGRATION_GUI_PORT_CHANNEL, null, [port1])
    })
  }

  function windowOf (entry: Shown): BaseWindow {
    const found = deps.windows.findTab(entry.owner)
    if (found === null) throw new Error('the tab of the package page is gone')
    return found.window.window
  }

  /** Opens the page of a package that is a dashboard integration as a tab of its own, in the session its rows have, and stays out of its way. */
  async function openInTab (owner: WebContents, dashboard: GuiDashboard): Promise<PackageGuiReply> {
    const held = openedIn.get(owner)
    if ((held !== undefined && !held.isDestroyed()) || opening.has(owner)) return { ok: false, reason: 'in-its-own-tab' }
    opening.add(owner)
    try {
      const page = await deps.dashboard()?.pageOf(dashboard.row)
      const found = deps.windows.findTab(owner)
      if (page === undefined || found === null) return { ok: false, reason: 'failed' }
      const tab = found.window.tabs.openIntegrationPage(page)
      if (tab === undefined) return { ok: false, reason: 'failed' }
      openedIn.set(owner, tab[1])
      return { ok: false, reason: 'in-its-own-tab' }
    } finally {
      opening.delete(owner)
    }
  }

  return {
    place: async (owner, rect) => {
      const name = guiNameOf(owner.getURL())
      if (name === undefined) return { ok: false, reason: 'not-installed' }
      const resolved = await packageGuiOf(deps.integrations, deps.names(), deps.holds, name)
      const held = shown.get(owner)
      if ('refusal' in resolved) {
        if (held !== undefined) end(held, false)
        return { ok: false, reason: resolved.refusal }
      }
      if (resolved.dashboard !== undefined) {
        if (held !== undefined) end(held, false)
        return await openInTab(owner, resolved.dashboard)
      }
      if (held?.name === name && held.page.url === resolved.url) {
        held.rect = rect
        sync(held)
        return { ok: true, view: owner.id }
      }
      if (stoppedOwners.has(owner)) return { ok: false, reason: 'stopped' }
      if (held !== undefined) end(held, false)
      const entry: Shown = { owner, name, page: resolved, rect, panel: undefined, parent: undefined, live: true, release: undefined, unwatch: [], pending: undefined, window: undefined, stopWindow: undefined, hostOf: undefined, connection: undefined }
      shown.set(owner, entry)
      watch(entry)
      return await open(entry)
    },
    hide: (owner) => {
      stoppedOwners.delete(owner)
      const held = shown.get(owner)
      if (held !== undefined) end(held, false)
    },
    dispose: () => {
      for (const entry of [...shown.values()]) end(entry, false)
    }
  }
}
