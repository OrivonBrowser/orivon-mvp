// What tells the rest of the shell of each tab and window a page's opens made. Tied to Electron through the contents it hands on.
import type { WebContents, WebContentsView } from 'electron'
import type { PopupHost } from './popups.js'

/** `host`, telling `opened` of every tab or window it makes for this page with its address
 * (chrome.webNavigation's onCreatedNavigationTarget). */
export function reportingOpens (host: PopupHost, opened: (target: WebContents, url: string) => void): PopupHost {
  const told = (target: WebContents | undefined, url: string): WebContents | undefined => {
    if (target !== undefined) opened(target, url)
    return target
  }
  const { adoptWindow } = host
  return {
    ...host,
    openTab: (url, active, loadOptions) => told(host.openTab(url, active, loadOptions), url),
    openBlobTab: (url, partition, active, loadOptions) => told(host.openBlobTab(url, partition, active, loadOptions), url),
    adoptPopup: (view, partition, url, active) => {
      host.adoptPopup(view, partition, url, active)
      opened(view.webContents, url)
    },
    ...(adoptWindow === undefined
      ? {}
      : {
          adoptWindow: (view: WebContentsView, partition: string | undefined, url: string) => {
            adoptWindow(view, partition, url)
            opened(view.webContents, url)
          }
        })
  }
}
