// The tabs of a page window: the one it was made with. Every other open goes to an ordinary window, a new one when
// there is none, as a link in another browser's popup opens in its main window.
import type { LoadURLOptions, WebContents, WebContentsView } from 'electron'
import type { IntegrationDashboard } from '../../newtab/dashboard-choice.js'
import type { InternalPageId } from '../../pages/internal-pages.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { TabManager } from '../tabs.js'

export class PageWindowTabs extends TabManager {
  /** Set by the window once it exists: the tabs of an ordinary window, made if there is none. */
  elsewhere?: () => TabManager

  private other (): TabManager | undefined {
    return this.tabCount === 0 ? undefined : this.elsewhere?.()
  }

  override createTab (url?: string, active = true, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice): string {
    const other = this.other()
    return other === undefined ? super.createTab(url, active, loadOptions, tunnelChoice) : other.createTab(url, active, loadOptions, tunnelChoice)
  }

  override openBlobTab (url: string, partition: string | undefined, active = true, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice): string {
    const other = this.other()
    return other === undefined ? super.openBlobTab(url, partition, active, loadOptions, tunnelChoice) : other.openBlobTab(url, partition, active, loadOptions, tunnelChoice)
  }

  override openTrusted (target?: string, partition?: string, tunnelChoice?: TabTunnelChoice): [string, WebContents] | undefined {
    const other = this.other()
    return other === undefined ? super.openTrusted(target, partition, tunnelChoice) : other.openTrusted(target, partition, tunnelChoice)
  }

  override openIntegrationPage (integration: IntegrationDashboard): [string, WebContents] | undefined {
    const other = this.other()
    return other === undefined ? super.openIntegrationPage(integration) : other.openIntegrationPage(integration)
  }

  override openInternal (page: InternalPageId, path = '/'): void {
    const other = this.other()
    if (other === undefined) super.openInternal(page, path)
    else other.openInternal(page, path)
  }

  override async openLocalFile (url: string, active = true): Promise<string | undefined> {
    const other = this.other()
    return await (other === undefined ? super.openLocalFile(url, active) : other.openLocalFile(url, active))
  }

  override openLocalFileNow (url: string, active = true): string | undefined {
    const other = this.other()
    return other === undefined ? super.openLocalFileNow(url, active) : other.openLocalFileNow(url, active)
  }

  override adoptPopup (view: WebContentsView, partition: string | undefined, active = true, tunnelChoice?: TabTunnelChoice): void {
    const other = this.other()
    if (other === undefined) super.adoptPopup(view, partition, active, tunnelChoice)
    else other.adoptPopup(view, partition, active, tunnelChoice)
  }

  /** No tab is moved, dragged or reopened into a page window. */
  override hasRoom (): boolean { return false }
}
