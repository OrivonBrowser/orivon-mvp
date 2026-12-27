// Deny-by-default gate for every Chromium permission a web page can ask
// for -- camera/microphone, clipboard reads, geolocation, MIDI, among
// others. `site-asks.ts` answers first for the names a site is asked about,
// then `allowed-permissions.ts` says which names pass outright, and
// `openExternal` and `notifications` pass only when the person says yes.
// Electron's own documented default, when no handler is installed on a
// session, is to APPROVE. See ./README.md's Design notes for why this is
// wired via `app.on('session-created', ...)` rather than at any one
// session's own construction site -- that placement is load-bearing, not a
// style choice, and moving it back "for clarity" reopens the gap.
import { join } from 'node:path'
import { app, session, type BaseWindow, type Session, type WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { Subsystem } from '../registry.js'
import { noteExclusiveAccess, type ExclusiveAccess } from '../shell/exclusive-access-notice.js'
import { confirmExternalLink } from '../shell/external-link-prompt.js'
import { windowShowing } from '../shell/showing-window.js'
import { EXCLUSIVE_ACCESS, isAllowed } from './allowed-permissions.js'
import { handleDevicePermission } from './device-permission-handler.js'
import { handleDisplayMedia } from './display-media-handler.js'
import { tabPromptState } from './tab-prompts.js'
import { createExternalLinks, type BuiltInLinkSource, type LinkRouting } from './external-links.js'
import { createGuiLinks } from './gui-links.js'
import { askSite } from '../site-settings/ask-site.js'
import { NotificationDecisions } from './notification-decisions.js'
import { sitePopups } from '../site-settings/site-popups.js'
import { siteAsks } from './site-asks.js'
import { createSiteNotifications, type NotificationState } from './site-notifications.js'
import { allowTabCaptureMediaRequest } from './tab-capture-media.js'

let decisions: NotificationDecisions | undefined
let privateRuntime = false

/** Every session's one store of per-site notification answers, so a site
 * decided in one partition is decided in all. */
export function notificationDecisions (): NotificationDecisions {
  decisions ??= new NotificationDecisions(privateRuntime ? null : join(app.getPath('userData'), 'notification-decisions.json'))
  return decisions
}

let linkRouting: LinkRouting<BaseWindow> | undefined

/** Lets a link of a scheme some app declares open in that app (d-0596); published once the shell exists, and until then every such link asks the OS question alone. */
export function configureLinkRouting (routing: LinkRouting<BaseWindow>): void {
  linkRouting = routing
}

let protocolOffer: ((scheme: string, url: string, from: BuiltInLinkSource) => Promise<boolean>) | undefined

/** Lets a link to a scheme a page's own site serves for the pages it opens go to the site's integration (`../integrations/protocol-on-the-fly.ts`); published once the shell exists. */
export function configureProtocolOffer (offer: (scheme: string, url: string, from: BuiltInLinkSource) => Promise<boolean>): void {
  protocolOffer = offer
}

let guiPageOpener: ((name: string, tab: WebContents) => void) | undefined

/** Lets an `orvint://GUI/<package.name>` link open the GUI page of that package, in front and beside the tab it came from; published once the windows exist, and until then such a link opens nothing. */
export function configureGuiLinks (open: (name: string, tab: WebContents) => void): void {
  guiPageOpener = open
}

const guiLinks = createGuiLinks<WebContents>({
  fresh: (tab) => sitePopups.personInput(tab),
  spend: (tab) => sitePopups.spendInput(tab),
  open: (name, tab) => {
    if (guiPageOpener === undefined) throw new Error('the shell is not ready')
    guiPageOpener(name, tab)
  },
  log: (line) => { console.warn(line) }
})

/**
 * An `orvint:` link the page of `tab` opened with `window.open`: the same door, the same press, as a link it followed. `window.open` does not say which frame
 * called it, so `ownPage` is whether the tab has no frame of another site at all (`ownPageOnly`). True only when the page of a package was opened.
 */
export function openGuiLink (tab: WebContents, url: string, ownPage: boolean): boolean {
  return guiLinks(tab, url, originFromUrl(tab.getURL()), ownPage)
}

const externalLinks = createExternalLinks({
  windowShowing,
  confirm: async (_window, question, tab) => await confirmExternalLink({ contents: tab }, question),
  routing: () => linkRouting,
  // The press a link that skips the question needs: the same input the door of a package's page reads.
  person: { fresh: (tab) => sitePopups.personInput(tab as unknown as WebContents), spend: (tab) => sitePopups.spendInput(tab as unknown as WebContents), pageOf: (tab) => originFromUrl((tab as unknown as WebContents).getURL()) },
  offered: () => protocolOffer,
  guiLink: (tab, url, from, ownPage) => { guiLinks(tab as unknown as WebContents, url, from, ownPage) }
})

/**
 * The question an `openExternal` request raises, asked for a link the page opens itself (a `window.open`), with the same rules as a clicked one: true only when the person said yes,
 * or when the scheme is set to go to the system and `byPerson` says a press of the person, already spent by the open, led to the link.
 */
export async function askExternalLink (tab: WebContents, url: string, byPerson: boolean, referrer = ''): Promise<boolean> {
  return await externalLinks(tab, { externalURL: url, ...openRequester(tab, referrer) }, { byPerson })
}

/** Who opened a window: the tab's page, unless it embeds pages of another origin, when only the referrer the engine sends says which of them. */
function openRequester (tab: WebContents, referrer: string): { requestingUrl: string, frame?: 'embedded' | 'either' } {
  const top = originFromUrl(tab.getURL())
  let framed = false
  try {
    framed = top !== null && tab.mainFrame.framesInSubtree.some((frame) => frame.origin !== top)
  } catch {
    // A tab going away: its question ends with it.
  }
  const from = originFromUrl(referrer)
  if (!framed || from === top) return { requestingUrl: tab.getURL() }
  return from === null ? { requestingUrl: tab.getURL(), frame: 'either' } : { requestingUrl: from, frame: 'embedded' }
}

let notificationsBlocked: () => boolean = () => false

/**
 * What the per-site installer knows about this process, before the first answer is read: a private runtime keeps its
 * notification answers in memory like every other per-site answer.
 */
export function configureSiteNotifications (options: { isPrivate: boolean }): void {
  privateRuntime = options.isPrivate
}

/** Whether `sites.notifications` is `block`; the per-site installer supplies it once the settings are loaded. */
export function setNotificationsBlockedCheck (check: () => boolean): void {
  notificationsBlocked = check
}

const siteNotifications = createSiteNotifications<object, WebContents>({
  decisions: { get: (origin) => notificationDecisions().get(origin), set: (origin, decision) => { notificationDecisions().set(origin, decision) } },
  windowShowing,
  // The same prompt under the address bar every per-site question uses, so the answer is the person's and the page cannot time it.
  ask: async (_window, _origin, tab) => await askSite(['notifications'], tab),
  blockedByDefault: () => notificationsBlocked()
})

/** What a page of `origin` reads as its notification permission. */
export function notificationState (origin: string): NotificationState {
  return siteNotifications.state(origin)
}

/** Answers a request that waits on the person. `granted` runs right after a `true` has been told to Electron. */
function answerWhenAsked (answer: Promise<boolean>, callback: (granted: boolean) => void, granted?: () => void): void {
  answer.then((value) => {
    callback(value)
    if (value) granted?.()
  }, () => { callback(false) })
}

/** Before the answer, so the shell is watching when the page enters
 * fullscreen; a notice that fails must never cost the page its answer. */
function noteForNotice (contents: WebContents, permission: string): void {
  if (!EXCLUSIVE_ACCESS.has(permission)) return
  try {
    noteExclusiveAccess(contents, permission as ExclusiveAccess)
  } catch (error) {
    console.error(`[permission-gate] no notice for ${permission}:`, error)
  }
}

/**
 * A place the engine never hands a page: the home folder, the system's own folders, another program's settings. Electron asks here when a drop or a picker names one,
 * and with nothing listening the page's call never settles (./DESIGN.md). Refused, it rejects with an `AbortError`, as in Chromium.
 */
const refuseRestricted = (_event: unknown, _details: unknown, answer: (action: 'allow' | 'deny' | 'tryAgain') => void): void => { answer('deny') }

/** Idempotent: installing the same handlers on a session twice (the
 * defensive `afterReady` call below, on top of whatever `session-created`
 * already covered) just overwrites each with an identical function. */
function denyByDefault (target: Session): void {
  target.setPermissionRequestHandler((contents, permission, callback, details) => {
    // A per-site asker answers first, for the names it owns and only in a tab.
    const sited = siteAsks.request(contents, permission, details)
    // An asker's `afterGrant` relies on Electron running the display handler synchronously inside `callback(true)`
    // (measured on Electron 44): a handler that ran later would make the display asker end every honest share. The
    // twenty-shares spec in `test/sites/e2e-screen-share-gate.test.ts` is the one that would catch the change.
    if (sited !== undefined) return answerWhenAsked(sited, callback, () => { siteAsks.afterGrant(contents, permission, details) })
    // A page an app shows in a <webview> reaches another program only if the
    // app decides to, through its own grants (ADR-0047): never through a prompt here.
    if (permission === 'openExternal') return contents.getType() === 'webview' ? callback(false) : answerWhenAsked(externalLinks(contents, details), callback)
    // A shown page never borrows the answer the person gave a site in a tab.
    if (permission === 'notifications') return contents.getType() === 'webview' ? callback(false) : answerWhenAsked(siteNotifications.request(contents, details), callback)
    if (permission === 'media') return callback(allowTabCaptureMediaRequest(contents, details))
    const allowed = isAllowed(permission, details)
    if (allowed) noteForNotice(contents, permission)
    callback(allowed)
  })
  // Synchronous, so it can never ask: an external link is always refused
  // here, and notifications answer from what the person already said.
  target.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const sited = siteAsks.check(contents, permission, requestingOrigin, details)
    if (sited !== undefined) return sited
    if (permission === 'notifications') return contents?.getType() !== 'webview' && siteNotifications.check(requestingOrigin, details.embeddingOrigin)
    // The extension-media asker, consulted above, answers for an extension's own page, and with true only for a
    // device the person stored as allowed. Every other 'media' check is always false, never a shape check --
    // allowTabCaptureMediaRequest's own doc says why: this handler fires
    // speculatively, with no getUserMedia() call behind it (marking
    // consumption here released a still-unredeemed grant early, measured),
    // AND it has no captured-tab identity to check against even when a real
    // call is behind it -- `wc`/`requestingOrigin` here are the REQUESTER's
    // own, never the target tab, so the tab-identity check
    // cannot be applied in this handler at all. Refusing 'media' here
    // outright costs nothing real: Electron only consults this handler to
    // decide whether to ask via setPermissionRequestHandler in the first
    // place for some call shapes, and the request handler above is the one
    // that actually grants a tab-capture 'media' call.
    if (permission === 'media') return false
    return isAllowed(permission, details)
  })
  // WebUSB and Web Serial have no path at all (ADR-0068). WebHID is answered by src/main/devices/, which binds its
  // handler in ./device-permission-handler.ts; until it does, and for any other device kind, the answer is no.
  target.setDevicePermissionHandler(handleDevicePermission)
  // Electron runs this only for a `media` request the handlers above granted, and Electron itself offers no
  // source without one: the default answers nothing (the page's call fails), and the display-capture gate binds
  // the handler that answers for a share the person picked (src/main/display-capture/).
  target.setDisplayMediaRequestHandler(handleDisplayMedia)
  target.off('file-system-access-restricted', refuseRestricted)
  target.on('file-system-access-restricted', refuseRestricted)
}

export const permissionGateSubsystem: Subsystem = {
  name: 'permission-gate',
  // A boundary the product's own headline claim depends on
  // (security-model.md: "apps only reach what they were granted")
  // enforcing nothing is exactly the failure registry.ts's `critical` flag
  // exists for -- see criticalFailureMessage's own doc comment.
  critical: true,
  beforeReady: () => {
    app.on('session-created', denyByDefault)
    // Watched from the start: a page's first press is before its first question, and a link's answer depends on it.
    app.on('web-contents-created', (_event, contents) => { tabPromptState(contents) })
  },
  // Belt-and-suspenders for a timing question this fix cannot fully close
  // from JS: Electron's own docs do not state exactly when the default
  // session is first created relative to a subsystem's beforeReady, only
  // that `session.defaultSession` itself is not safe to read until
  // app.whenReady() resolves. If 'session-created' already caught it, this
  // is a harmless no-op re-application.
  afterReady: () => {
    denyByDefault(session.defaultSession)
  }
}
