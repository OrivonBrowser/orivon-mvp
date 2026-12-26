// Every web contents that shows an app's origin or runs in its own partition: its tabs, and the pages no tab shows (a
// popup, the host of a web context). Electron-bound: it asks the session.
import { session, webContents } from 'electron'
import type { WebContents } from 'electron'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { appSessionPartition } from '../shell/app-session.js'
import { wasOpenedByPage } from '../shell/opened-by-page.js'

/**
 * A page at the origin is the app's in whichever session it is: an app that runs where websites run has its popups
 * and hosts among the pages of every other site there. One with a partition of its own has that partition's pages too,
 * whatever address they show. The hidden documents an integration's host runs in are not among them: Orivon opened them itself, they
 * show the origin's address, and a reload or a close from outside ends the host in the middle of a call.
 */
export function pagesOfOrigin (origin: string): readonly WebContents[] {
  // Only an origin that has a partition: asking for one creates it, on disk.
  const partition = appSessionPartition(origin)
  const own = partition === undefined ? undefined : session.fromPartition(partition)
  return webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && !isIntegrationHost(contents) && (contents.session === own || originOfAddress(contents.getURL()) === origin))
}

/** Whether `contents` is a popup: a view a page opened, whether or not its `opener` link was cut since. A view the shell parks on a blank page is none, and a failed read of the link counts as none. */
export function isPopup (contents: WebContents): boolean {
  if (wasOpenedByPage(contents)) return true
  try {
    return contents.opener !== null && contents.opener !== undefined
  } catch {
    return false
  }
}

/**
 * Every popup that shows no address of an origin of its own (`about:blank`, a `blob:` address) and whose main frame runs as `origin`: a popup a
 * page of the origin opened, which `pagesOfOrigin` cannot find by its address. A tab's parked view is none of them.
 */
export function blankPagesOf (origin: string): readonly WebContents[] {
  return webContents.getAllWebContents().filter((contents) => {
    if (contents.isDestroyed() || isIntegrationHost(contents) || !isPopup(contents) || /^https?:/iu.test(contents.getURL())) return false
    try {
      return contents.mainFrame.origin === origin
    } catch {
      return false
    }
  })
}

/** The renderer process (Chromium's own id for it) that runs `page`'s main frame; undefined for a page that has none to read, such as one whose renderer is gone. */
export function processOf (page: WebContents): number | undefined {
  try {
    return page.mainFrame.processId
  } catch {
    return undefined
  }
}

/**
 * Every page, of any origin or session, whose main frame runs in one of `processes`: ending a renderer takes each of them with it, and a
 * process is locked to a site, not an origin, so a sibling subdomain's page can share one with a page of the origin (one it opened, or one
 * the browser put there). The hidden documents of integration hosts are not among them, as in `pagesOfOrigin`.
 */
export function pagesInProcesses (processes: ReadonlySet<number>): readonly WebContents[] {
  if (processes.size === 0) return []
  return webContents.getAllWebContents().filter((contents) => {
    if (contents.isDestroyed() || isIntegrationHost(contents)) return false
    const process = processOf(contents)
    return process !== undefined && processes.has(process)
  })
}

/** The origin an address shows, as the URL parser spells it; undefined for an address with none. The shell's caller names origins this way. */
function originOfAddress (address: string): string | undefined {
  try {
    const { origin } = new URL(address)
    return origin === 'null' ? undefined : origin
  } catch {
    return undefined
  }
}
