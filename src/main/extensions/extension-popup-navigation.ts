// Which extension pages a popup, side panel or background page may open with window.open(), and where its own
// navigation may go. Pure.

import { keepPanelOnExtension, type PanelNavigation } from './side-panel-navigation.js'

const PREFIX = 'chrome-extension://'

/** `web_accessible_resources` in either shape: MV2 is a list of paths, MV3 names who may load each list. */
function accessibleTo (declared: unknown, asker: string, path: string): boolean {
  if (!Array.isArray(declared)) return false
  const matches = (glob: unknown): boolean => typeof glob === 'string' &&
    new RegExp(`^${glob.replace(/^\//, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path)
  return declared.some((entry: unknown) => {
    if (typeof entry === 'string') return matches(entry)
    const { resources, extension_ids: ids } = (entry ?? {}) as { resources?: unknown, extension_ids?: unknown }
    return Array.isArray(ids) && (ids.includes('*') || ids.includes(asker)) && Array.isArray(resources) && resources.some(matches)
  })
}

/**
 * Whether the extension page showing `opener` may open `target`, asked by the document `referrer` names (an extension
 * page sends none). Its own extension's pages, or another's web-accessible ones; never for a website framed inside it.
 */
export function mayOpenExtensionPage (opener: string, referrer: string, target: string, accessibleOf: (id: string) => unknown): boolean {
  if (/^https?:/i.test(referrer) || !opener.startsWith(PREFIX)) return false
  const from = new URL(opener).hostname
  const to = new URL(target)
  return to.hostname === from || accessibleTo(accessibleOf(to.hostname), from, to.pathname.replace(/^\//, ''))
}

/** Keeps the page on its own extension: a navigation that leaves it is handed to `open`, a frame inside it is left alone. */
export function keepOnOwnExtension (current: () => string, open: (target: string) => void): (event: PanelNavigation, target: string) => void {
  return (event, target) => {
    const url = current()
    const own = url.startsWith(PREFIX) ? `${PREFIX}${new URL(url).hostname}/` : PREFIX
    keepPanelOnExtension(own, open)(event, target)
  }
}
