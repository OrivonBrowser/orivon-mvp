// How a tab comes into the collection: a new tab, a blob: tab, a trusted
// caller's target, one of the shell's own pages, or a popup Chromium already
// made. It builds through the factory and registers through the narrow host
// TabManager gives it, so it holds no tab state itself. A tab that loads a web
// page waits for ../startup/web-ready.ts first; the new-tab page and the shell's
// own pages never do.
import type { LoadURLOptions, WebContents, WebContentsView } from 'electron'
import { canonicalAddress, internalUrl } from '../pages/internal-pages.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import { fileProtocolFuse, knownFileProtocolFuse } from '../local-files/file-fuse.js'
import type { FileProtocolFuse } from '../local-files/file-fuse.js'
import { deferUntilWebReady, isWebContentReady, webContentReady } from '../startup/web-ready.js'
import type { IntegrationDashboard } from '../newtab/dashboard-choice.js'
import type { BuiltTab, TabFactory } from './tab-factory.js'
import type { TabRecord } from './tab-types.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import type { PreviewMark } from '../preview/preview-tab.js'

export interface TabOpenerHost {
  add: (id: string, record: TabRecord) => void
  activate: (id: string) => void
  /** Pushes state to the chrome. */
  changed: () => void
  atCapacity: () => boolean
  activeId: () => string | null
  records: () => Iterable<readonly [string, TabRecord]>
  /** A tab opened on the start page, in front: where the keyboard goes is decided for it (./new-tab-focus.ts). Absent in tests. */
  freshTabInFront?: (id: string, contents: WebContents) => void
  /** Tells the person a local file was not opened because this copy of Orivon cannot open one safely. Absent in tests. */
  localFilesRefused?: () => void
}

export class TabOpener {
  constructor (
    private readonly host: TabOpenerHost,
    private readonly factory: TabFactory
  ) {}

  // `active` false leaves the view detached (nowhere live to land, pane-host.ts's fix is the other
  // half) behind the current tab, until a later `activateTab` -- popups.ts's `windowOpenHandler` on
  // a middle/ctrl-click. `loadOptions` -- `loadOptionsFor`'s doc: a form submit's referrer/POST body.
  private addAndShow (built: BuiltTab & { target: string }, active: boolean, loadOptions?: LoadURLOptions): string {
    this.host.add(built.id, built.record)
    if (active) this.host.activate(built.id)
    else this.host.changed()
    void built.record.view.webContents.loadURL(built.target, loadOptions)
    return built.id
  }

  /** `active`/`loadOptions` -- `addAndShow`'s own doc. `tunnelChoice` is the choice of the tab this one is opened from, which it keeps. Refuses rather than crashes at MAX_TABS
   * -- a caller that uses the id (a split's partner) checks atCapacity() first. With a `url` before web pages may load, the tab opens when they may and this answers the active
   * tab's id, as at the limit. */
  createTab (url?: string, active = true, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice): string {
    if (this.host.atCapacity()) return this.host.activeId() ?? ''
    if (url !== undefined && deferUntilWebReady(() => { this.createTab(url, active, loadOptions, tunnelChoice) })) return this.host.activeId() ?? ''
    const built = this.factory.content(url, tunnelChoice)
    const id = this.addAndShow(built, active, loadOptions)
    if (url === undefined && active) this.host.freshTabInFront?.(id, built.record.view.webContents)
    return id
  }

  /** A same-origin blob: URL a no-guest popup open wants (popups.ts's own doc), directly in
   * `partition` -- the opener's own; skips `createTab`'s partitionForTarget/sanitizeDirectUrl,
   * neither of which fits a URL with no origin of its own that nobody could ever type. */
  openBlobTab (url: string, partition: string | undefined, active = true, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice): string {
    if (this.host.atCapacity()) return this.host.activeId() ?? ''
    if (deferUntilWebReady(() => { this.openBlobTab(url, partition, active, loadOptions, tunnelChoice) })) return this.host.activeId() ?? ''
    return this.addAndShow(this.factory.blob(url, partition, tunnelChoice), active, loadOptions)
  }

  /** A local file in a new tab of its local-files session, whole (query and fragment kept). Undefined for a URL `localFileKey` refuses, at MAX_TABS, and unless the binary's
   * file-protocol fuse is off: with it on, a local page could read other files, so no tab opens and the person is told. The binary is read on the first open only
   * (README.md's Design notes), so that one open waits for the answer; every later one is as quick as any other tab. Before web pages may load it waits for them too. */
  openLocalFile (url: string, active = true): Promise<string | undefined> {
    if (this.host.atCapacity()) return Promise.resolve(undefined)
    if (!isWebContentReady()) return webContentReady().then(() => this.openLocalFile(url, active))
    if (knownFileProtocolFuse() !== undefined) return Promise.resolve(this.openLocalFileNow(url, active))
    return fileProtocolFuse().then((fuse) => this.host.atCapacity() ? undefined : this.openWithFuse(url, active, fuse))
  }

  /** `openLocalFile` for a caller that needs the id at once: undefined, with nothing said, while the fuse has not been read yet or web pages may not load yet. */
  openLocalFileNow (url: string, active = true): string | undefined {
    const known = knownFileProtocolFuse()
    if (known === undefined || !isWebContentReady() || this.host.atCapacity()) return undefined
    return this.openWithFuse(url, active, known)
  }

  private openWithFuse (url: string, active: boolean, fuse: FileProtocolFuse): string | undefined {
    if (fuse !== 'off') {
      this.host.localFilesRefused?.()
      return undefined
    }
    const built = this.factory.localFile(url)
    return built === undefined ? undefined : this.addAndShow(built, active)
  }

  /** createTab() for a trusted caller (the extension host): skips the sanitizeDirectUrl gate that refuses chrome-extension: outright, since its own policy already checked `target`. `partition` is the session the page must run in when the caller names one (a profile's, for a page of an extension in it, or the one `tunnelChoice` calls for). A `target` before web pages may load opens when they may, and this answers undefined, as at the limit. */
  openTrusted (target?: string, partition?: string, tunnelChoice?: TabTunnelChoice): [string, WebContents] | undefined {
    if (this.host.atCapacity()) return undefined
    if (target !== undefined && deferUntilWebReady(() => { this.openTrusted(target, partition, tunnelChoice) })) return undefined
    const built = target === undefined ? this.factory.content() : this.factory.trusted(target, partition, tunnelChoice)
    this.host.add(built.id, built.record)
    void built.record.view.webContents.loadURL(built.target)
    this.host.activate(built.id)
    if (target === undefined) this.host.freshTabInFront?.(built.id, built.record.view.webContents)
    return [built.id, built.record.view.webContents]
  }

  /** The page of an integration's dashboard in a tab of its own, in front (`TabFactory.integrationPage`). Undefined at MAX_TABS, and while web pages may not load yet. */
  openIntegrationPage (integration: IntegrationDashboard): [string, WebContents] | undefined {
    if (this.host.atCapacity()) return undefined
    if (deferUntilWebReady(() => { this.openIntegrationPage(integration) })) return undefined
    const built = this.factory.integrationPage(integration)
    this.host.add(built.id, built.record)
    void built.record.view.webContents.loadURL(integration.url)
    this.host.activate(built.id)
    return [built.id, built.record.view.webContents]
  }

  /** Shows one of the shell's own pages: the tab that already has it, or a new
   * one. A page has one tab per window, so a second request finds the first
   * (and takes it to `path` if it is elsewhere). Only the shell calls this: a
   * website's `window.open` reaches `createTab`, which refuses an `orivon:`
   * URL. Its view stays on its page (./pages/internal-tab.ts). */
  openInternal (requested: InternalPageId, requestedPath = '/'): void {
    // A page asked for by a place a name stands for (a built-in package's page) opens as that place.
    const { page, path } = canonicalAddress(requested, requestedPath)
    const url = internalUrl(page, path)
    for (const [id, record] of this.host.records()) {
      if (record.internalPage !== page) continue
      this.host.activate(id)
      if (!record.view.webContents.isDestroyed() && record.view.webContents.getURL() !== url) void record.view.webContents.loadURL(url)
      return
    }
    if (this.host.atCapacity()) return

    const { id, record } = this.factory.internal(page)
    this.host.add(id, record)
    void record.view.webContents.loadURL(url)
    this.host.activate(id)
  }

  /** A preview's view in front, loading the address `target` of its content; undefined at MAX_TABS (../preview/). */
  openPreview (view: WebContentsView, mark: PreviewMark, partition: string, target: string): string | undefined {
    if (this.host.atCapacity()) return undefined
    const { id, record } = this.factory.preview(view, mark, partition)
    this.host.add(id, record)
    view.webContents.loadURL(target).catch((error: unknown) => { console.error('[preview] the first load failed:', error) })
    this.host.activate(id)
    return id
  }

  /** A popup Chromium already created (./popups.ts); it navigates itself. `active` -- `addAndShow`'s doc. */
  adoptPopup (view: WebContentsView, partition: string | undefined, active = true, tunnelChoice?: TabTunnelChoice): void {
    const { id, record } = this.factory.popup(view, partition, tunnelChoice)
    this.host.add(id, record)
    if (active) this.host.activate(id)
    else this.host.changed()
  }
}
