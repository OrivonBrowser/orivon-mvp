// Wires the scopes of the schemes a site serves for the pages it opens (`protocol-on-the-fly.ts`) to the running browser: the sheet and the new tab behind a
// page's link, the end of a tab's scope with the pages it leaves, and the press of Add to browser on the page a load outside every scope gets. Tied to
// Electron through the events of the tabs it watches. Rationale: README.md.

import { app } from 'electron'
import type { WebContents } from 'electron'
import type { ProtocolScopes } from '../../integrations/protocol-scopes.js'
import { ADDRESSES } from '../../protocols/address.js'
import type { PageTracker } from '../children/page-tracker.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import type { SubsystemContext } from '../registry.js'
import { configureProtocolOffer } from '../sessions/permission-gate.js'
import { askQuestion } from '../shell/question/ask-question.js'
import { loadForPage } from '../shell/page-started-load.js'
import { configureScopedLinks } from '../shell/scoped-links.js'
import { sitePopups } from '../site-settings/site-popups.js'
import { protocolScopes } from '../verifier/protocol-scopes-store.js'
import type { OnTheFly } from './on-the-fly.js'
import type { OnTheFlySinks } from './on-the-fly-sinks.js'
import { addToBrowserScheme, createProtocolOffer, scopeToAdd } from './protocol-on-the-fly.js'

type Context = Pick<SubsystemContext, 'openTabs' | 'showNotice' | 'integrationInstall' | 'windowForSender'>

/** Whether a row the person installed, or one the browser ships, serves `scheme`: a claim for one site's scope is neither. */
const servedByRow = (scheme: string): boolean => ADDRESSES.claimedSchemes().some((claim) => claim.scheme === scheme && claim.onlyFrom === undefined)

/** What pressing Add to browser does: the ordinary install of the integration the scope serves, asked in the tab, and the page loaded again once it is in. */
async function addToBrowser (ctx: Context, scopes: ProtocolScopes, contents: WebContents, scheme: string, url: string): Promise<void> {
  // Only the person's press on the page a load outside every scope got: a click or key spends the input, so a page cannot raise the question by
  // setting the fragment, and one press raises it once.
  const scope = scopeToAdd(scheme, contents.id, { scopes, servedByRow, personInput: sitePopups.personInput(contents) })
  if (scope === undefined || ctx.integrationInstall === undefined) return
  sitePopups.spendInput(contents)
  const caller = dialogCallerFor(contents, (sender) => ctx.windowForSender?.(sender as WebContents))
  const reply = await ctx.integrationInstall.addOne(scope.origin, scope.declarationId, caller)
  if (reply.outcome === 'refused') ctx.showNotice?.({ title: `${scope.name} was not added`, message: reply.words ?? 'Orivon could not add it.' })
  if (reply.outcome !== 'installed' || contents.isDestroyed()) return
  const plain = new URL(url)
  plain.hash = ''
  await contents.loadURL(plain.href)
}

/** `failed` says the failure of an install the page's press asked for: its error may quote the site's address, so it is the caller's sink, which in a private session writes none. */
export function installProtocolScopes (ctx: Context, onTheFly: () => Pick<OnTheFly, 'offersFor' | 'choose' | 'chosen'> | undefined, pages: Pick<PageTracker, 'onceEmpty'>, failed: OnTheFlySinks['failed'], scopes: ProtocolScopes = protocolScopes): void {
  const offer = createProtocolOffer<WebContents>({
    onTheFly,
    scopes,
    ask: async (tab, spec) => await askQuestion({ contents: tab }, spec, { endOnNavigation: true }),
    // The tab is opened in place of the page's own link, so its load takes the cookies that page's would.
    open: (url, from) => {
      const tab = ctx.openTabs?.open(url, from)
      if (tab !== undefined) loadForPage(tab, from.getURL(), url)
      return tab
    },
    servedUrl: (url) => ADDRESSES.servedUrl(url),
    endsWith: (origin, end) => { pages.onceEmpty(origin, end) },
    tell: (title, message) => { ctx.showNotice?.({ title, message }) }
  })
  // The gate hands the tab it asks in, a `WebContents`, as the narrow shape it reads.
  configureProtocolOffer(async (scheme, url, from) => await offer.offer(scheme, url, { tab: from.tab as unknown as WebContents, origin: from.origin }))
  configureScopedLinks(offer.openScoped)

  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    const id = contents.id
    contents.on('did-navigate', (_navigateEvent, url) => { scopes.navigated(id, url) })
    contents.on('did-navigate-in-page', (_navigateEvent, url, isMainFrame) => {
      const scheme = isMainFrame ? addToBrowserScheme(url) : undefined
      if (scheme !== undefined) addToBrowser(ctx, scopes, contents, scheme, url).catch((error: unknown) => { failed('[integrations] adding a site\'s protocol integration from its page failed:', error) })
    })
    contents.on('destroyed', () => { scopes.gone(id) })
  })
}
