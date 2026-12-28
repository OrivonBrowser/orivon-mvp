// Wires the content settings once the settings are loaded: pop-ups blocked
// unless the person's own input opened them, JavaScript and images switched
// off per site, sound silenced per site, and downloads a page starts on its
// own asked about. Every request-level rule is a handler on the one web-request
// owner of each session a website runs in (never `session.webRequest`, which a
// second registration would silently replace). The script and image handlers are on the
// owner only while some rule can block that kind, and read the rule per request.
import type { Session, WebContents } from 'electron'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import { forEachAppSession } from '../../loader/electron/serve.js'
import { isAppOrigin } from './app-origin.js'
import { handlerWhileNeeded } from '../sessions/handler-while-needed.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { applyMuted } from '../shell/signals/audio.js'
import { askSite } from './ask-site.js'
import { createAutoDownloads } from './auto-downloads.js'
import { createContentRules, isPdf, requestPage, withScriptBlock, workerOrigins } from './content-rules.js'
import type { ContentKind } from './content-rules.js'
import { pageAccess } from './page-access.js'
import { createPopupBlocker } from './popup-blocker.js'
import { siteContentBlocks } from './site-content-blocks.js'
import { popupBlocks, sitePopups, tabInteraction } from './site-popups.js'
import { siteSound } from './site-sound.js'

/** After the privacy controls (order 20): whatever they did to a response, the script block is added to the result. */
const CONTENT_ORDER = 30
const WEB = ['http://*/*', 'https://*/*']
const WEB_ADDRESS = (url: string): boolean => url.startsWith('http://') || url.startsWith('https://')

export const installContentSettings: ShellInstaller = {
  name: 'content-settings',
  install: (_app, services, ctx) => {
    const { settings, siteSettings } = services
    const rules = createContentRules({
      store: siteSettings,
      defaultFor: (kind: ContentKind) => settings.get(`sites.${kind}`) === 'block' ? 'block' : 'allow',
      isApp: (origin) => isAppOrigin(ctx, origin)
    })

    sitePopups.bind(createPopupBlocker({ rules, interaction: tabInteraction, blocks: popupBlocks }))
    // Where each tab's top frame is going: tells a request the new document sent from one its stylesheet sent.
    const navigating = new WeakMap<WebContents, string>()
    // A tab moved to another window is announced again with the same page.
    const watched = new WeakSet<WebContents>()
    const watchNavigation = (contents: WebContents): void => {
      if (watched.has(contents)) return
      watched.add(contents)
      const note = (details: { isMainFrame: boolean, isSameDocument: boolean, url: string }): void => {
        if (details.isMainFrame && !details.isSameDocument) navigating.set(contents, details.url)
      }
      contents.on('did-start-navigation', note)
      contents.on('did-redirect-navigation', note)
    }
    services.tabLifecycle.subscribe({
      tabCreated: (contents) => { sitePopups.watch(contents); watchNavigation(contents) },
      viewReplaced: (_old, contents) => { sitePopups.watch(contents); watchNavigation(contents) }
    })
    const pageOf = (details: Parameters<typeof requestPage>[0] & { webContents?: WebContents | undefined }): string | undefined =>
      requestPage({ ...details, navigating: details.webContents === undefined ? undefined : navigating.get(details.webContents) })

    // A kind can be blocked when its default is "block" or any site was told to block it.
    const canBlock = (kind: 'javascript' | 'images'): boolean => settings.get(`sites.${kind}`) === 'block' || siteSettings.hasBlock(kind)
    const scriptBlockFailed = createCancelLog('[content-settings] a page\'s script block could not be judged against the site\'s rule, so its scripts were blocked')
    const imageFailed = createCancelLog('[content-settings] an image could not be judged against the site\'s rule, so it was cancelled')
    // A page a site's service worker answers from its own cache never reaches the script block below, so a site
    // whose JavaScript is blocked has its workers taken off: its next page comes from the network, where the block applies.
    // By origin it is `clearData` that is asked: it takes the workers of third parties framed in the site too, which
    // are stored under the site and which `clearStorageData` keeps.
    const dropWorkersIn = (target: Session, origin?: string): void => {
      const dropped = origin === undefined
        ? target.clearStorageData({ storages: ['serviceworkers'] })
        : target.clearData({ dataTypes: ['serviceWorkers'], origins: workerOrigins(origin) })
      void dropped.catch((error: unknown) => { console.error('[content-settings] a site\'s service workers could not be taken off:', error) })
    }
    /** What a session first seen now may still hold from before the block: the blocked sites' workers, or, while blocking is the default, those of every site not allowed. */
    const dropStoredWorkers = (target: Session): void => {
      const answers = siteSettings.entries().filter((entry) => entry.kind === 'javascript')
      if (settings.get('sites.javascript') !== 'block') {
        for (const entry of answers) if (entry.value === 'block') dropWorkersIn(target, entry.origin)
        return
      }
      const allowed = answers.filter((entry) => entry.value === 'allow').flatMap((entry) => workerOrigins(entry.origin))
      if (allowed.length === 0) dropWorkersIn(target)
      else {
        void target.clearData({ dataTypes: ['serviceWorkers'], excludeOrigins: allowed })
          .catch((error: unknown) => { console.error('[content-settings] a session\'s service workers could not be taken off:', error) })
      }
    }

    // Every session a site's page runs in, an app served from its own included: a rule the person set for a site holds wherever it runs.
    const covered = new Set<Session>()
    const cover = (target: Session): void => {
      if (covered.has(target)) return
      covered.add(target)
      const owner = webRequestOwnerFor(target)
      // The owner matches a handler by address alone, so each one checks the kind of request it is about.
      const wanted = [
        handlerWhileNeeded(() => canBlock('javascript'), () => owner.onHeadersReceived(CONTENT_ORDER, { urls: WEB, types: ['mainFrame', 'subFrame', 'object'] }, WEB_ADDRESS, (details, current) => {
          try {
            // 'object' is the document an <object> or <embed> holds.
            if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame' && details.resourceType !== 'object') return current
            // A main frame's own address is the page; any other document's page is the top document it sits in.
            const page = details.resourceType === 'mainFrame' ? details.url : pageOf(details)
            if (!rules.scriptsBlocked(page) || isPdf(current.responseHeaders)) return current
            return { ...current, responseHeaders: withScriptBlock(current.responseHeaders) }
          } catch (error) {
            // The composer takes a failing handler for "no opinion", which is a pass: a page whose rule cannot be read loads with its scripts blocked, as the person may have asked.
            scriptBlockFailed(error)
            try {
              return { ...current, responseHeaders: withScriptBlock(current.responseHeaders) }
            } catch {
              return { ...current, cancel: true }
            }
          }
        })),
        handlerWhileNeeded(() => canBlock('images'), () => owner.onBeforeRequest(CONTENT_ORDER, { urls: WEB, types: ['image'] }, WEB_ADDRESS, (details, current) => {
          try {
            return details.resourceType === 'image' && rules.imagesBlocked(pageOf(details)) ? { cancel: true } : current
          } catch (error) {
            // The composer takes a failing handler for "no opinion", which is a pass: a block that cannot be judged holds.
            imageFailed(error)
            return { cancel: true }
          }
        }))
      ]
      const syncHandlers = (): void => { for (const handler of wanted) handler.sync() }
      syncHandlers()
      settings.onChange(syncHandlers)
      siteSettings.onChange(syncHandlers)
      // A page that was open when its site was blocked keeps its scripts until it loads again, and can register its worker anew.
      target.serviceWorkers.on('registration-completed', (_event, { scope }) => {
        if (rules.scriptsBlocked(scope)) dropWorkersIn(target, new URL(scope).origin)
      })
      dropStoredWorkers(target)
    }
    forEachWebsiteSession(cover)
    forEachAppSession(cover)

    siteSound.bind((pageUrl, openerUrl) => rules.soundBlocked(pageUrl, openerUrl))
    const applySound = (): void => {
      for (const window of services.windows.all()) {
        for (const id of window.tabs.ids()) {
          const record = window.tabs.record(id)
          if (record !== undefined) applyMuted(record)
        }
        window.tabs.changed()
      }
    }
    siteSettings.onChange(applySound)
    siteContentBlocks.bind((pageUrl) => rules.scriptsBlocked(pageUrl) || rules.imagesBlocked(pageUrl) || rules.soundBlocked(pageUrl))
    siteSettings.onChange(() => { siteContentBlocks.changed() })
    const dropWorkers = (origin?: string): void => { for (const target of covered) dropWorkersIn(target, origin) }
    siteSettings.onChange((origin) => { if (origin !== null && rules.scriptsBlocked(origin)) dropWorkers(origin) })
    settings.onChange(({ key }) => {
      if (key === 'sites.sound') applySound()
      if (key === 'sites.javascript' || key === 'sites.images' || key === 'sites.sound') siteContentBlocks.changed()
      if (key === 'sites.javascript' && settings.get('sites.javascript') === 'block') dropWorkers()
    })

    services.downloads.onStart(createAutoDownloads({
      store: siteSettings,
      defaultFor: () => settings.get('sites.autoDownloads') === 'block' ? 'block' : 'ask',
      isApp: (origin) => isAppOrigin(ctx, origin),
      isTab: (contents) => services.windows.findTab(contents) !== null,
      ask: askSite,
      access: pageAccess
    }))
  }
}
