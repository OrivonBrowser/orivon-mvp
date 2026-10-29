// The composition root's mechanism.
//
// Each subsystem -- broker, shim, loader, trust indicator, Nostr, telemetry --
// registers itself in src/main/subsystems.ts rather than editing app lifecycle
// code, so adding one is an APPEND (two lines: an import and a list entry) and
// never an edit to shared logic. Git merges appends at different positions of
// a list cleanly; it does not merge two edits to the same conditional.
//
// Without this, src/main/index.ts is the file every future stream must edit to
// wire itself in, which makes it the repository's worst merge surface at
// exactly the moment several streams are running at once. See
// docs/development/parallel-work.md.
//
// TWO PHASES, because Electron forces it: protocol.registerSchemesAsPrivileged
// must be called BEFORE the app is ready, and a range-capable streaming
// scheme, such as a torrent app's media path would use, needs it. A single
// phase would make whichever stream adds one restructure index.ts --
// exactly what this exists to prevent.
//
// This module imports nothing from electron at runtime: `App` is a type-only
// import, erased by verbatimModuleSyntax. That erasure is what makes the two
// functions below unit testable without launching Electron.
import type { App, BaseWindow, WebContents } from 'electron'
import type { Broker } from '../broker/broker-contracts.js'
import type { CodeGrantAsker } from '../broker/use-contracts.js'
import type { Loader, LoadResult } from '../loader/index.js'
import type { GrantedWithoutInstall } from './install/grant-without-install.js'
import type { DialogCaller } from './consent/request-grant.js'
import type { SchemeHost } from '../broker/transport/ipc-validation.js'
import type { CapabilityRequest, WebsiteScore } from '../contracts/index.js'
import type { ExtensionsApi } from './extensions/extensions-subsystem.js'
import type { AppUpdates } from './install/app-updates.js'
import type { MixedVerdict } from '../trust/score-mix.js'
import type { SofteningLookup } from './consent/score-softening.js'
import type { PrivateTunnel } from './launch/launch-context.js'
import type { RouteService } from './route/route-service.js'
import type { StandardsService } from './standards/standards-service.js'
import type { BuiltinHealth } from './integrations/builtin-health.js'
import type { IntegrationHost } from './integration-host/integration-host-subsystem.js'
import type { CatalogueService } from './integrations/catalogue-service.js'
import type { IntegrationInstall } from './integrations/integration-install.js'
import type { IntegrationsService } from './integrations/integrations-service.js'
import { createPublishedSlot } from './published-slot.js'

export interface SubsystemContext {
  readonly app: App
  /**
   * This process is a private session: it keeps nothing after it ends, so a subsystem that would
   * persist something about the person, or report it, must not. Fixed for the life of the process.
   */
  readonly privateSession: boolean
  /**
   * The tunnel this private session is held to: the whole browser goes through it from the first request, and nothing in the
   * process may turn that off. Null when it is not held to one. Fixed for the life of the process.
   */
  readonly privateTunnel: PrivateTunnel | null
  /**
   * The running app's one `Broker`. Nothing else in the process may
   * construct a second one: two independently-constructed brokers mean two
   * disagreeing grant ledgers for one running app, so every subsystem that
   * needs a `Broker` -- the app loader, the trust indicator, whatever
   * eventually issues a real grant -- must read this SAME instance rather
   * than build its own.
   *
   * Undefined until the broker subsystem's `afterReady` runs; `runAfterReady`
   * is sequential (this file's own doc above), which is what makes "the
   * broker subsystem writes it, a later one reads it" reliable rather than a
   * race -- your subsystem must be listed AFTER `brokerIpcSubsystem` in
   * `subsystems.ts` to see it (that file's own header says so too).
   *
   * `readonly` here is not just documentation: `createSubsystemContext`
   * below returns an object whose `broker` is a get-only accessor backed by
   * a module-private slot, so `ctx.broker = x` is a TypeError at runtime, not
   * only a type error at compile time. `publishBroker` is the only way in.
   */
  readonly broker: Broker | undefined
  /**
   * The running app's one `Loader`, same guarantee as `broker` and for the
   * same reason: two independently-constructed Loaders would disagree about
   * what is installed for one running app. Undefined until the loader
   * subsystem's `afterReady` runs; a subsystem reading this must be listed
   * after `loaderSubsystem` in `subsystems.ts`.
   */
  readonly loader: Loader | undefined
  /**
   * OrivonApp.requestGrant's mechanism (`../request-grant.js`'s `requestGrant`,
   * closed over this process's one `Broker` and its consent surface) --
   * queue item 4.1's "whatever eventually issues a real grant" that
   * `broker`'s own doc comment above already anticipated. Published here
   * rather than constructed ad hoc by whichever caller eventually needs it
   * (a future control-channel case in `../broker/transport/ipc.ts`), for the
   * same one-instance reason `broker`/`loader` are: it must close over THIS
   * process's one `Broker`, never a second one built for convenience.
   * Undefined until `requestGrantSubsystem`'s `afterReady` runs; a subsystem
   * reading this must be listed after it in `subsystems.ts`, which itself
   * must be listed after `brokerIpcSubsystem`.
   *
   * `caller` (`./consent/request-grant.js`'s `DialogCaller`) is built by
   * whoever calls this -- `../broker/transport/ipc.ts`'s CONTROL handler,
   * from the real sending `WebContents` -- so the dialog this may show can
   * be parented to the calling tab's window and skipped or discounted once
   * that tab is gone or has moved on (`docs/architecture/security-model.md`).
   */
  readonly requestGrant: ((origin: string, request: CapabilityRequest, caller?: DialogCaller, abandoned?: AbortSignal) => Promise<boolean>) | undefined
  /**
   * `../app-install.js`'s `installFromHint`, closed over this process's one
   * `Broker`/`Loader` and the real install-time consent dialog (d-0025,
   * S4-4) -- `app-install.ts` itself stays free of any Electron import, the
   * same reason `requestGrant`'s own mechanism does, so this is where the
   * three come together. Same one-instance guarantee as `broker`/`loader`/
   * `requestGrant`, for the same reason: whoever wires the discovery
   * trigger (S4-2) must read this, never construct a second one. Undefined
   * until this subsystem's `afterReady` runs; a subsystem reading this must
   * be listed after it, which itself must be listed after both
   * `brokerIpcSubsystem` and `loaderSubsystem`.
   *
   * `caller` is the same `DialogCaller` `requestGrant` above takes, built by
   * `./install/manifest-hint.ts` from the frame that reported the hint.
   */
  readonly installApp: ((hintingOrigin: string, hintedUrl: string, caller?: DialogCaller) => Promise<LoadResult | GrantedWithoutInstall>) | undefined
  /**
   * Resolves the window CURRENTLY holding a tab's `WebContents`, or
   * undefined if none can be found (the tab closed, or moved somewhere this
   * process lost track of) -- the one piece of the shell's own state
   * (`./shell/window-registry.js`'s `WindowRegistry`) a consent dialog needs,
   * to parent itself to the tab that asked rather than floating free of
   * every window on screen.
   *
   * Published in `main/index.ts` itself, once the shell's `WindowRegistry`
   * exists -- NOT a subsystem: every subsystem's `afterReady` runs during
   * `runAfterReady`, before `createShellServices` ever builds one, so
   * nothing here could publish it any earlier. A reader must therefore treat
   * `undefined` as routine even late in startup, and always call THROUGH
   * this accessor rather than capture its value -- see
   * `requestGrantSubsystem`'s and `manifestHintSubsystem`'s own wiring for
   * the lazy-thunk shape that makes that safe.
   */
  readonly windowForSender: ((sender: WebContents) => BaseWindow | undefined) | undefined
  /**
   * Shows the person a message in the window they are using: what a layer that may not import the shell's panel code
   * (the broker's transport) calls to say a request was refused. Published in `main/index.ts` with `windowForSender`,
   * for the same reason, so a reader treats `undefined` as routine early in startup and reads it at the moment of use.
   */
  readonly showNotice: ((notice: { readonly title: string, readonly message: string }) => void) | undefined
  /**
   * `orivon.trust.websiteScore`'s lookup (ADR-0058), which asks the person's Web3 Score providers through the shell's
   * settings and network stack. Published in `main/index.ts` once the shell exists, so a reader treats `undefined` as
   * routine early in startup and reads it at the moment of the call, as `../broker/transport/ipc.ts` does.
   */
  readonly websiteScore: ((origin: string, address: string) => Promise<WebsiteScore>) | undefined
  /**
   * What an app's `orivon.app.onOpenUrl`, `requestSchemeHandler` and `isSchemeHandler` reach (d-0596): the routing of a
   * link scheme to an app, built with the shell. Published in `main/index.ts`, so a reader treats `undefined` as
   * routine early in startup and reads it at the moment of the call, as `../broker/transport/ipc.ts` does.
   */
  readonly schemeHost: SchemeHost | undefined
  /**
   * The network route each app can have (`./route/`): which apps are routed through the person's proxy, the front their
   * Chromium sessions use and the route the broker and the loader read. Published by `routeSubsystem`, which is
   * critical and listed above the broker: an app flagged as routed whose route did not start would go direct.
   */
  readonly routes: RouteService | undefined
  /**
   * The standards of this process (`./standards/`): the registry of modules, the router that sends a call of a code to
   * its provider, the tracker of calls waiting, the providers and their connection levels. Published by
   * `standardsSubsystem`, which is critical (an official module that differs from its pin must stop the launch) and
   * listed above the broker, so that what the broker is given from it exists first.
   */
  readonly standards: StandardsService | undefined
  /**
   * The registry of this profile's integrations (`./integrations/`): the built-ins and the installed integrations in the
   * person's order, and what they accepted for each. Published by `integrationsSubsystem`, which is listed below the
   * loader; a private session's holds only the built-ins it allows and the copies the person allowed, and keeps its
   * changes in memory. A reader treats `undefined` as routine early in startup.
   */
  readonly integrations: IntegrationsService | undefined
  /**
   * What adds and removes the integrations a site offers: reads the site, checks it, asks the person once and writes (`./integrations/install-runner.ts`).
   * Published by `integrationInstallSubsystem`, listed below the loader, the broker and the integrations; a reader treats `undefined` as routine early in startup.
   */
  readonly integrationInstall: IntegrationInstall | undefined
  /** The pool of sealed hosts (`./integration-host/`): starts one on demand, ends one before its integration is removed. Published by `integrationHostSubsystem`; `undefined` is an integration with no host. */
  readonly integrationHost: IntegrationHost | undefined
  /** Who provides a code, record type or namespace, matched on this computer against the catalogue feeds (`./integrations/catalogue-service.ts`). Published by `catalogueSubsystem`; a reader treats `undefined` as no catalogue. */
  readonly catalogue: CatalogueService | undefined
  /**
   * What each row of the registry reports about itself: working, starting, needs setup or failing. Published once the
   * settings are read (`../main/networks/builtins-runner.ts`), as it reads them and the nodes; a reader treats `undefined`
   * as a row with nothing to report.
   */
  readonly integrationHealth: BuiltinHealth | undefined
  /**
   * The question `orivon.use` puts to the person before a site may use a standard (`./consent/code-grant-subsystem.ts`): drawn in
   * the asking tab's panel, one per site at a time, and answered with the groups left on. Published by `codeGrantSubsystem`, which
   * is listed after the broker; `../broker/transport/ipc.ts` reads it live on every `use.request`, so a request that arrives
   * before it exists is answered `unavailable`.
   */
  readonly askCodeGrant: CodeGrantAsker | undefined
  /**
   * Whether the WebContents making a call is attributed to the origin it
   * claims -- `isAttributedSession`'s (`../broker/policy/origin.js`)
   * injected other half. Every renderer-reachable broker channel
   * (`../broker/transport/ipc.ts`'s CONTROL_CHANNEL and SYNC_CONTROL_CHANNEL,
   * `./install/manifest-hint.ts`'s MANIFEST_HINT) reads this to refuse a
   * call from a WebContents that never committed this origin in the session
   * it belongs in.
   *
   * Published here, not built inside `../broker/transport/ipc.ts` itself,
   * because answering it needs facts this policy layer never reaches for
   * itself: the loader's cache state (`isOriginServedFromCacheSync`, and
   * `src/broker/` must never import `src/loader/`, `../broker/README.md`),
   * and a per-document commit record only Electron's own `did-navigate`
   * event can produce. `./sessions/session-attribution.ts` is the one place
   * that builds it; it must be listed before `brokerIpcSubsystem` in
   * `subsystems.ts` so this is already published by the time the broker
   * channels wire themselves up.
   */
  readonly senderAttributed: ((sender: unknown, origin: string) => boolean) | undefined
  /**
   * `./extensions/extensions-subsystem.js`'s install/uninstall/enable/list
   * surface, closed over this process's one `session.defaultSession` and
   * `userData` path -- same one-instance guarantee as `broker`/`loader`/
   * `requestGrant`/`installApp`: a second one could load extensions into a
   * different session than the one every extension actually runs in later
   * packages read. Undefined until `extensionsSubsystem`'s `afterReady`
   * runs; a subsystem reading this must be listed after it in
   * `subsystems.ts`.
   */
  readonly extensions: ExtensionsApi | undefined
  /**
   * An installed app's moved name, as offers: what is pending for an origin, and taking one. Published by
   * `appInstallSubsystem`, closed over the one broker and loader; the key icon and the site-info popover read it.
   */
  readonly appUpdates: AppUpdates | undefined
  /**
   * The tabs open now, in every window, by origin. Published in `main/index.ts` with `windowForSender`, for the same
   * reason: the shell's window registry exists only once the shell is built, so a reader treats `undefined` as
   * routine early in startup and reads it at the moment of use.
   */
  readonly openTabs: OpenTabs | undefined
  /** The Web3 Score providers' mixed verdict on a page identifier (`./browsing/mixed-score-client.ts`), published with `openTabs`. */
  readonly scoreVerdictFor: ((id: string | undefined, waitMs?: number) => Promise<MixedVerdict>) | undefined
  /** Whether an origin's high-risk rows are shown softened, and the score badge a question draws for it, from one read of the shield (`./consent/score-softening.ts`), published with `openTabs`. */
  readonly scoreSofteningFor: SofteningLookup | undefined
}

export interface OpenTabs {
  /** Every live tab, in any window, whose page is on `origin`, the ones the person can see first. */
  readonly on: (origin: string) => WebContents[]
  /** The origins that have a live tab, each once. */
  readonly origins: () => string[]
  /** Opens `url` in a new tab in front, in the window that holds `from` (a tab's contents), else in the window in use. */
  readonly open: (url: string, from: unknown) => void
}

const brokerSlot = createPublishedSlot<Broker>('broker', 'a second Broker would create two disagreeing grant ledgers for one running app')
const loaderSlot = createPublishedSlot<Loader>('loader', 'a second Loader would create two disagreeing ideas of what is installed for one running app')
const askCodeGrantSlot = createPublishedSlot<CodeGrantAsker>('askCodeGrant', 'a second one could draw a question the first does not know is open, and a site could be asked twice at once')
const requestGrantSlot = createPublishedSlot<(origin: string, request: CapabilityRequest, caller?: DialogCaller, abandoned?: AbortSignal) => Promise<boolean>>('requestGrant', 'a second one could close over a different Broker instance than the one every other subsystem reads')
const installAppSlot = createPublishedSlot<(hintingOrigin: string, hintedUrl: string, caller?: DialogCaller) => Promise<LoadResult | GrantedWithoutInstall>>('installApp', 'a second one could close over a different Broker or Loader instance than the one every other subsystem reads')
const senderAttributedSlot = createPublishedSlot<(sender: unknown, origin: string) => boolean>('senderAttributed', 'a second one could disagree with the first about which sender is attributed to which origin, and every broker channel must apply the same answer')
const extensionsSlot = createPublishedSlot<ExtensionsApi>('extensions', 'a second one could load into a different session than the one every extension actually runs in')
const windowForSenderSlot = createPublishedSlot<(sender: WebContents) => BaseWindow | undefined>('windowForSender', 'a second one could disagree about which window currently holds a given tab')

const appUpdatesSlot = createPublishedSlot<AppUpdates>('appUpdates', 'a second one could close over a different Broker or Loader and offer updates the first never heard of')
const openTabsSlot = createPublishedSlot<OpenTabs>('openTabs', 'a second one could disagree about which tabs are open')
const scoreVerdictForSlot = createPublishedSlot<(id: string | undefined, waitMs?: number) => Promise<MixedVerdict>>('scoreVerdictFor', 'a second one could ask different providers than the ones the person has on')

const scoreSofteningForSlot = createPublishedSlot<SofteningLookup>('scoreSofteningFor', 'a second one could soften a prompt on the word of a different provider than the one the person chose')
const websiteScoreSlot = createPublishedSlot<(origin: string, address: string) => Promise<WebsiteScore>>('websiteScore', 'a second one would keep a second set of per-caller caches, and a page could tell them apart')
const schemeHostSlot = createPublishedSlot<SchemeHost>('schemeHost', 'a second one would keep a second queue of links, and an app would hear each link from only one of them')
const routesSlot = createPublishedSlot<RouteService>('routes', 'a second one would keep a second set of fronts, and a session could be pointed at one the broker does not know')
const integrationsSlot = createPublishedSlot<IntegrationsService>('integrations', 'a second one would hold a second registry of the person\'s integrations, and a change made to one would not reach what the other keeps')
const integrationInstallSlot = createPublishedSlot<IntegrationInstall>('integrationInstall', 'a second one would keep a second line of installs, and two of them could add the same integration at once')
const integrationHostSlot = createPublishedSlot<IntegrationHost>('integrationHost', 'a second one would run a second set of hosts, so the cap on live hosts and the end of a host before its integration is removed would each cover only part of them')
const catalogueSlot = createPublishedSlot<CatalogueService>('catalogue', 'a second one would read the feeds again and offer entries the first never matched')
const integrationHealthSlot = createPublishedSlot<BuiltinHealth>('integrationHealth', 'a second one would report a row working that the first reports needing setup')
const standardsSlot = createPublishedSlot<StandardsService>('standards', 'a second one would hold a second registry and a second set of providers, and a call could be answered by a provider the person never ordered')
const showNoticeSlot = createPublishedSlot<(notice: { readonly title: string, readonly message: string }) => void>('showNotice', 'a second one could draw a message somewhere the first does not')

class SubsystemContextImpl implements SubsystemContext {
  readonly app: App
  readonly privateSession: boolean
  readonly privateTunnel: PrivateTunnel | null

  constructor (app: App, privateSession: boolean, privateTunnel: PrivateTunnel | null) {
    this.app = app
    this.privateSession = privateSession
    this.privateTunnel = privateSession ? privateTunnel : null
  }

  get broker (): Broker | undefined {
    return brokerSlot.get(this)
  }

  get loader (): Loader | undefined {
    return loaderSlot.get(this)
  }

  get requestGrant (): ((origin: string, request: CapabilityRequest, caller?: DialogCaller, abandoned?: AbortSignal) => Promise<boolean>) | undefined {
    return requestGrantSlot.get(this)
  }

  get askCodeGrant (): CodeGrantAsker | undefined {
    return askCodeGrantSlot.get(this)
  }

  get installApp (): ((hintingOrigin: string, hintedUrl: string, caller?: DialogCaller) => Promise<LoadResult | GrantedWithoutInstall>) | undefined {
    return installAppSlot.get(this)
  }

  get senderAttributed (): ((sender: unknown, origin: string) => boolean) | undefined {
    return senderAttributedSlot.get(this)
  }

  get extensions (): ExtensionsApi | undefined {
    return extensionsSlot.get(this)
  }

  get windowForSender (): ((sender: WebContents) => BaseWindow | undefined) | undefined {
    return windowForSenderSlot.get(this)
  }

  get appUpdates (): AppUpdates | undefined {
    return appUpdatesSlot.get(this)
  }

  get openTabs (): OpenTabs | undefined {
    return openTabsSlot.get(this)
  }

  get scoreVerdictFor (): ((id: string | undefined, waitMs?: number) => Promise<MixedVerdict>) | undefined {
    return scoreVerdictForSlot.get(this)
  }

  get scoreSofteningFor (): SofteningLookup | undefined {
    return scoreSofteningForSlot.get(this)
  }

  get standards (): StandardsService | undefined {
    return standardsSlot.get(this)
  }

  get integrations (): IntegrationsService | undefined {
    return integrationsSlot.get(this)
  }

  get integrationHost (): IntegrationHost | undefined {
    return integrationHostSlot.get(this)
  }

  get integrationInstall (): IntegrationInstall | undefined {
    return integrationInstallSlot.get(this)
  }

  get catalogue (): CatalogueService | undefined {
    return catalogueSlot.get(this)
  }

  get integrationHealth (): BuiltinHealth | undefined {
    return integrationHealthSlot.get(this)
  }

  get showNotice (): ((notice: { readonly title: string, readonly message: string }) => void) | undefined {
    return showNoticeSlot.get(this)
  }

  get websiteScore (): ((origin: string, address: string) => Promise<WebsiteScore>) | undefined {
    return websiteScoreSlot.get(this)
  }

  get schemeHost (): SchemeHost | undefined {
    return schemeHostSlot.get(this)
  }

  get routes (): RouteService | undefined {
    return routesSlot.get(this)
  }
}

/**
 * The one way to build a `SubsystemContext`. `main/index.ts` calls this
 * once, at startup, and threads the result through `runAfterReady`.
 */
export function createSubsystemContext (app: App, privateSession = false, privateTunnel: PrivateTunnel | null = null): SubsystemContext {
  return new SubsystemContextImpl(app, privateSession, privateTunnel)
}

/**
 * The one sanctioned way to set `ctx.broker`. Throws if a broker has
 * already been published, so an accidental second `Broker` -- built by a
 * subsystem that should have read `ctx.broker` instead of constructing its
 * own -- fails loudly right away rather than silently overwriting the first
 * one and splitting the grant ledger (`SubsystemContext.broker`'s own doc
 * comment). This matches `runBeforeReady`'s own "must never be quiet"
 * philosophy above, applied to a different failure.
 */
export function publishBroker (ctx: SubsystemContext, broker: Broker): void {
  brokerSlot.publish(ctx, broker)
}

/** The one sanctioned way to set `ctx.loader` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishLoader (ctx: SubsystemContext, loader: Loader): void {
  loaderSlot.publish(ctx, loader)
}

/** The one sanctioned way to set `ctx.requestGrant` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishRequestGrant (ctx: SubsystemContext, requestGrant: (origin: string, request: CapabilityRequest, caller?: DialogCaller, abandoned?: AbortSignal) => Promise<boolean>): void {
  requestGrantSlot.publish(ctx, requestGrant)
}

/** The one sanctioned way to set `ctx.askCodeGrant` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishAskCodeGrant (ctx: SubsystemContext, askCodeGrant: CodeGrantAsker): void {
  askCodeGrantSlot.publish(ctx, askCodeGrant)
}

/** The one sanctioned way to set `ctx.installApp` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishInstallApp (ctx: SubsystemContext, installApp: (hintingOrigin: string, hintedUrl: string, caller?: DialogCaller) => Promise<LoadResult | GrantedWithoutInstall>): void {
  installAppSlot.publish(ctx, installApp)
}

/** The one sanctioned way to set `ctx.senderAttributed` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishSenderAttributed (ctx: SubsystemContext, senderAttributed: (sender: unknown, origin: string) => boolean): void {
  senderAttributedSlot.publish(ctx, senderAttributed)
}

/** The one sanctioned way to set `ctx.extensions` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishExtensions (ctx: SubsystemContext, extensions: ExtensionsApi): void {
  extensionsSlot.publish(ctx, extensions)
}

/** The one sanctioned way to set `ctx.windowForSender` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishWindowForSender (ctx: SubsystemContext, windowForSender: (sender: WebContents) => BaseWindow | undefined): void {
  windowForSenderSlot.publish(ctx, windowForSender)
}

/** The one sanctioned way to set `ctx.appUpdates` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishAppUpdates (ctx: SubsystemContext, appUpdates: AppUpdates): void {
  appUpdatesSlot.publish(ctx, appUpdates)
}

/** The one sanctioned way to set `ctx.openTabs` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishOpenTabs (ctx: SubsystemContext, openTabs: OpenTabs): void {
  openTabsSlot.publish(ctx, openTabs)
}

/** The one sanctioned way to set `ctx.scoreVerdictFor` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishScoreVerdictFor (ctx: SubsystemContext, verdictFor: (id: string | undefined, waitMs?: number) => Promise<MixedVerdict>): void {
  scoreVerdictForSlot.publish(ctx, verdictFor)
}

/** The one sanctioned way to set `ctx.scoreSofteningFor` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishScoreSofteningFor (ctx: SubsystemContext, softeningFor: SofteningLookup): void {
  scoreSofteningForSlot.publish(ctx, softeningFor)
}

/** The one sanctioned way to set `ctx.showNotice` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishShowNotice (ctx: SubsystemContext, showNotice: (notice: { readonly title: string, readonly message: string }) => void): void {
  showNoticeSlot.publish(ctx, showNotice)
}

/** The one sanctioned way to set `ctx.websiteScore` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishWebsiteScore (ctx: SubsystemContext, websiteScore: (origin: string, address: string) => Promise<WebsiteScore>): void {
  websiteScoreSlot.publish(ctx, websiteScore)
}

/** The one sanctioned way to set `ctx.schemeHost` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishSchemeHost (ctx: SubsystemContext, schemeHost: SchemeHost): void {
  schemeHostSlot.publish(ctx, schemeHost)
}

/** The one sanctioned way to set `ctx.routes` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishRoutes (ctx: SubsystemContext, routes: RouteService): void {
  routesSlot.publish(ctx, routes)
}

/** The one sanctioned way to set `ctx.standards` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishStandards (ctx: SubsystemContext, standards: StandardsService): void {
  standardsSlot.publish(ctx, standards)
}

/** The one sanctioned way to set `ctx.integrationHost` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationHost (ctx: SubsystemContext, host: IntegrationHost): void {
  integrationHostSlot.publish(ctx, host)
}

/** The one sanctioned way to set `ctx.integrations` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrations (ctx: SubsystemContext, integrations: IntegrationsService): void {
  integrationsSlot.publish(ctx, integrations)
}

/** The one sanctioned way to set `ctx.integrationInstall` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationInstall (ctx: SubsystemContext, install: IntegrationInstall): void {
  integrationInstallSlot.publish(ctx, install)
}

/** The one sanctioned way to set `ctx.catalogue` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishCatalogue (ctx: SubsystemContext, catalogue: CatalogueService): void {
  catalogueSlot.publish(ctx, catalogue)
}

/** The one sanctioned way to set `ctx.integrationHealth` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationHealth (ctx: SubsystemContext, health: BuiltinHealth): void {
  integrationHealthSlot.publish(ctx, health)
}

export {
  criticalFailureMessage,
  runAfterReady,
  runBeforeQuit,
  runBeforeReady
} from './subsystem-run.js'
export type { Subsystem, SubsystemFailure } from './subsystem-run.js'
