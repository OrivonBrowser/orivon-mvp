// A published app's first visit (ADR-0075, ADR-0076): the page loads at once as an ordinary website, with no grant. The
// manifest is read beside it and the person is asked as soon as it is; beside the question the app is cached (the
// declared tree read, every file downloaded and checked, kept staged) once the page has loaded, whatever the answer
// will be. Grant all, or Close with some switch on, grants what is on, serves the app checked, pins what was staged
// and reloads the tab as the app; Close with every switch off keeps the plain website and stops the caching. Any file
// that is not the declared one is bad data: the page is stopped and the origin taken away. No Electron: the
// tab's screens and its way into the app are the `SetupHost` the caller brings.

import { originFromUrl } from '../../broker/policy/origin.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { FirstDeclaration, FirstManifestApp, Loader, PendingConsent } from '../../loader/index.js'
import type { BadData, LiveHooks, LiveVersion } from '../../loader/serve/live-serve.js'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { applyInstallConsent, askInstallConsent } from '../consent/install-consent-ask.js'
import type { InstallAsk } from '../consent/install-consent-ask.js'
import type { InstallConsentPrompt } from '../consent/install-consent.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { keepingAs } from '../route/read-way.js'
import type { PageWay } from '../route/route-state.js'
import type { CapabilityPromptPrompt } from '../consent/update-outcomes.js'
import type { GivenGrants } from '../verifier/unchecked-source.js'
import type { DeclinedApps } from './declined-apps.js'
import { judgeBundle, visitKind } from './first-visit-decisions.js'
import { outsideOriginQueue, withOriginQueue } from './origin-queue.js'
import { createKeeper, heldOf } from './first-visit-keeper.js'
import type { Keeper } from './first-visit-keeper.js'

/** What a block does to the pages of an app: see `FirstVisitDeps.blocked`. */
export interface Blocking {
  readonly emptied: Promise<void>
  readonly dismissed: Promise<void>
}

export interface FirstVisitDeps {
  readonly broker: Broker
  readonly loader: Pick<Loader, 'readManifest' | 'readDeclaration' | 'serveLive' | 'endLive' | 'rememberConsent' | 'pendingConsents' | 'fetchForInstall' | 'installFetched' | 'pinFor'>
  readonly consent?: InstallConsentPrompt | undefined
  /** The origins whose question was closed with every switch off: written by that press of Close and by nothing else. */
  readonly declined: Pick<DeclinedApps, 'has' | 'add' | 'remove'>
  /**
   * Empties every open tab of an origin, and `entered` (the tab this visit let in), closes the other pages of its
   * partition, and covers the tabs with a sheet, when bad data is found after they were let in. `emptied` settles once
   * nothing of the app runs any more; `dismissed` once the person has read the sheet.
   */
  readonly blocked?: ((origin: string, sheet: SetupSheet, entered: object | undefined) => Blocking) | undefined
  /**
   * Names the tab this visit sends into the app, from before the app is served until the tab is sent: the pages of the origin
   * that load again when the app starts to be served leave it out, since the visit loads it itself. Returns the end of that.
   */
  readonly entering?: ((tab: object | undefined) => () => void) | undefined
  /** Resolves, within a bound, when the verifier host has been told the shell serves the origin: true when it has. The tab loads as the app after it, so the host answers that load as the shell. */
  readonly hostTold?: (() => Promise<boolean>) | undefined
  /** The question a pinned app's update asks when it wants more than it holds, asked of a new version of an app that is not yet pinned; "keep the current version" is a no. Without it a widened version is never followed. */
  readonly capabilityPrompt?: CapabilityPromptPrompt | undefined
  /** Who to ask, in which tab, when a new version of an app asks for more than it was granted. */
  readonly askerFor?: ((origin: string) => DialogCaller | undefined) | undefined
  /** Called when an origin becomes, or stops being, an app Orivon was never let into, so the chrome can ask again about its key. */
  readonly changed?: (() => void) | undefined
  /** How the tab the visit is in leaves (`../sessions/page-way.ts`): what is read of the origin for the visit, the download after its answer too, leaves the same way whatever other tabs show it. Absent, it follows what tabs show. */
  readonly wayOf?: ((caller: DialogCaller | undefined) => PageWay | undefined) | undefined
  /** Whether the origin is an app with a session of its own by now, which leaves by its own route and no tab's. */
  readonly keepsOwnRoute?: ((origin: string) => boolean) | undefined
  /** How long after a tab is let in the background download waits, so it begins once the first page is up. */
  readonly backgroundDelayMs?: number | undefined
  /** The longest the caching waits for the first page to finish loading; `FIRST_PAGE_HOLD_MS` when unset. */
  readonly firstPageHoldMs?: number | undefined
}

/**
 * A sheet over the tab. `blocked` has no way forward: a file is not the one the site declared, or the verifier
 * proved the content not what its address names (`invalid`). `download-failed` offers Try again.
 */
export type SetupSheet =
  | {
    readonly kind: 'blocked'
    readonly name: string
    readonly differing: readonly string[]
    readonly differingCount: number
    readonly rootMatches: boolean
    /** The verifier's own reason, set when the files could not be verified rather than differing from a declaration. */
    readonly invalid?: string
  }
  | { readonly kind: 'download-failed', readonly name: string, readonly reason: string }

/** The tab a first visit happens in. */
export interface SetupHost {
  /** Resolves what the person chose; a sheet with no way forward resolves `leave`. */
  sheet: (sheet: SetupSheet) => Promise<'retry' | 'leave'>
  /** The app is let in: the tab reloads as the app. */
  enter: () => void
  /** The site stays the plain website the tab already shows: not an app, or the person said no. */
  plain: () => void
  /** The visit ends with the tab showing neither: the screens are taken away. */
  end: () => void
  /** The tab this visit is in, as the opaque value `blocked` is handed back: a tab whose first page failed to load shows no address of the origin, yet is the one that must be covered. */
  tab?: () => object | undefined
  /** Resolves when the page the visit began on has finished loading, or can no longer finish (the tab moved on or was destroyed); at once when it is not loading. Never rejects. Without it the caching does not wait for the page. */
  pageLoaded?: () => Promise<void>
  /**
   * Read as the question is answered, while the page it was put on is still shown: what confirms the grants given there for the loads that follow, when nothing checked that page and an integration
   * served it. Undefined for any other page, whose grants are asked about again as every grant is.
   */
  uncheckedPage?: () => Promise<((given: GivenGrants) => Promise<void>) | undefined>
  /** Read at the same moment: what the page the question was answered on was served under, which the grants of its codes record. */
  servedUnder?: () => Promise<GivenUnder | undefined>
}

/** How the download ended: `pinned`, `blocked` (bad data, the origin was taken away), or `unfinished` (silent; the next visit finishes it). */
export type BackgroundOutcome = 'pinned' | 'blocked' | 'unfinished'

export type FirstVisitResult =
  /** The person said yes and the app is let in (or was, had the tab not left); `background` settles when the download has ended. */
  | { readonly outcome: 'entered', readonly background: Promise<BackgroundOutcome>, readonly keeper?: Keeper }
  /** Another visit finished first: the origin is an app Orivon holds now (`settling`: with its download still going), or the person said no there. The host was not used. */
  | { readonly outcome: 'known' | 'declined' | 'settling' }
  /** The person dismissed the question (Escape, a timeout): nothing is recorded, and for the rest of the run the origin is not asked about again. The staged cache is kept for as long. */
  | { readonly outcome: 'later', readonly keeper?: Keeper, readonly declares?: readonly string[] }
  /** The same tab already has a visit to this origin running (a reload, the page's own hint): this one was dropped. */
  | { readonly outcome: 'duplicate' }
  | { readonly outcome: 'plain', readonly why: 'website' | 'unread' | 'denied', readonly declares?: readonly string[], /** Why the manifest could not be read, for the log; the read of an `unread` page. */ readonly reason?: string }
  | { readonly outcome: 'blocked', readonly differing: readonly string[] }
  | { readonly outcome: 'failed', readonly reason: string }
  | { readonly outcome: 'left' }
  | { readonly outcome: 'rejected', readonly reason: string }

/** The longest the first look at an address waits to learn whether it is an app: a page that is no app, or a gateway that is slow, is let through as an ordinary page after this. */
export const MANIFEST_PROBE_MS = 10_000

/**
 * Runs one first visit to `hintedUrl`, whose origin must be `hintingOrigin`. Never rejects. `signal` ends the
 * visit's own reads when the tab closes or leaves; it does not stop the download after entry, which belongs to the
 * app the person allowed. A tab is entered only if it is still where the visit began.
 */
export async function runFirstVisit (deps: FirstVisitDeps, hintingOrigin: string, hintedUrl: string, caller: DialogCaller | undefined, host: SetupHost, signal?: AbortSignal): Promise<FirstVisitResult> {
  const origin = originFromUrl(hintedUrl)
  if (origin === null) return { outcome: 'rejected', reason: `hintedUrl is not a valid app origin: ${hintedUrl}` }
  if (hintingOrigin !== origin) return { outcome: 'rejected', reason: `a hint from ${hintingOrigin} may only install its own origin's app, not ${origin}` }

  const gone = (): boolean => signal?.aborted === true || (caller !== undefined && !caller.stillOn(origin))
  const left = (): FirstVisitResult => { host.end(); return { outcome: 'left' } }

  // The page is already on screen. The first look at the manifest is bounded only because the page may turn out to be no app at all.
  const read = await deps.loader.readManifest(hintedUrl, MANIFEST_PROBE_MS)
  if (gone()) return left()
  if (read.kind === 'website') { host.plain(); return { outcome: 'plain', why: 'website' } }
  if (read.kind === 'unread') { host.plain(); return { outcome: 'plain', why: 'unread', reason: read.reason } }
  const { name } = read.manifest

  // From here, beside the question: the app is cached, and the tree it declares is read.
  const keeper = createKeeper(deps, origin, hintedUrl, heldOf(read, undefined))
  keeper.cache(host.pageLoaded?.())
  const reading = new AbortController()
  const stopReading = (): void => { reading.abort() }
  signal?.addEventListener('abort', stopReading, { once: true })
  const track = (): { done: boolean, tree: Promise<FirstDeclaration> } => {
    const started = deps.loader.readDeclaration(read, reading.signal)
    const tracked = { done: false, tree: started.catch((error: unknown): FirstDeclaration => ({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) })) }
    void tracked.tree.then(() => { tracked.done = true }).catch((error: unknown) => { console.error('[install] reading a declaration failed:', error) })
    return tracked
  }
  let declared = track()
  // A manifest its own tree contradicts, or content the verifier proves wrong, is known before the answer: the page stops now.
  void declared.tree.then(async (tree) => {
    if (tree.kind === 'mismatch') await keeper.block({ differing: tree.differing })
    else if (tree.kind === 'failed' && tree.integrity === true) await keeper.block({ differing: [], invalid: tree.reason })
  }).catch((error: unknown) => { console.error('[install] blocking an app on a bad declaration failed:', error) })
  let entered = false
  let notNow = false
  try {
    // The page keeps running while the question is open, and the question goes when the app is stopped or the tab leaves the origin.
    const withdrawn = signal === undefined ? keeper.signal : AbortSignal.any([keeper.signal, signal])
    const ask = await askInstallConsent(deps.broker, deps.consent, origin, read.manifest, caller === undefined ? undefined : { ...caller, signal: withdrawn, unheld: true })
    if (keeper.stopped()) return left()
    if (gone()) return left()
    if (ask.outcome === 'left') {
      notNow = true
      host.end()
      return { outcome: 'later', keeper, ...(read.manifest.standards === undefined ? {} : { declares: read.manifest.standards }) }
    }
    if (ask.outcome === 'denied') {
      deps.declined.add(origin)
      deps.changed?.()
      host.plain()
      return { outcome: 'plain', why: 'denied', ...(read.manifest.standards === undefined ? {} : { declares: read.manifest.standards }) }
    }

    // Asked now, beside the tree: what the page is counts at the answer, and the app replaces it below.
    const confirm = ask.outcome === 'accepted'
      ? host.uncheckedPage?.().catch((error: unknown) => { console.error('[first-visit] how the page was served could not be read; its grants are asked about again', origin, error); return undefined })
      : undefined
    const under = ask.outcome === 'accepted'
      ? host.servedUnder?.().catch((error: unknown) => { console.error('[first-visit] what the page was served under could not be read', origin, error); return undefined })
      : undefined
    let declaration: FirstDeclaration
    for (;;) {
      declaration = await declared.tree
      if (keeper.stopped()) return left()
      if (gone()) return left()
      if (declaration.kind !== 'failed' || declaration.integrity === true) break
      const choice = await host.sheet({ kind: 'download-failed', name, reason: declaration.reason })
      if (choice !== 'retry') { host.end(); return { outcome: 'failed', reason: declaration.reason } }
      declared = track()
    }
    // A manifest its own tree contradicts, or content the verifier proved wrong, has already stopped the page (above).
    if (declaration.kind === 'mismatch' || declaration.kind === 'failed') return left()

    const result = await letIn(deps, { origin, hintedUrl, read, ask, declaration: declaration.kind === 'declared' ? declaration.declaration : undefined, gone, host, keeper, confirm: await confirm, under: await under })
    entered = result.outcome === 'entered'
    return result
  } finally {
    signal?.removeEventListener('abort', stopReading)
    reading.abort()
    // Whatever was cached for an app nobody let in is thrown away.
    if (!entered && !notNow) await keeper.cancel()
  }
}

export interface Entry {
  readonly origin: string
  readonly hintedUrl: string
  readonly read: FirstManifestApp
  readonly ask: InstallAsk
  readonly declaration: Extract<FirstDeclaration, { kind: 'declared' }>['declaration'] | undefined
  readonly gone: () => boolean
  readonly host: SetupHost
  readonly keeper: Keeper
  /** `SetupHost.uncheckedPage`'s answer for the page the question was answered on. */
  readonly confirm: ((given: GivenGrants) => Promise<void>) | undefined
  readonly under: GivenUnder | undefined
}

/**
 * The person said yes and the tree is known: serve the app, register it, grant what was accepted, send the tab in,
 * remember the consent, and begin the download. The order leaves nothing half-done: serving first (so a failure opens
 * the site as a website with nothing granted), then the registration and grants, then the tab.
 */
async function letIn (deps: FirstVisitDeps, entry: Entry): Promise<FirstVisitResult> {
  const release = deps.entering?.(entry.host.tab?.())
  try {
    return await letInTab(deps, entry)
  } finally {
    release?.()
  }
}

async function letInTab (deps: FirstVisitDeps, entry: Entry): Promise<FirstVisitResult> {
  const { origin, read, host, keeper } = entry
  const { name } = read.manifest
  const left = (): FirstVisitResult => { host.end(); return { outcome: 'left' } }
  keeper.declared(entry.declaration)

  // The serving, the registration, the grants and the record are one step as far as a block is concerned: one that lands
  // meanwhile waits for the step's end and then takes it all away, and the step stops at the first sign of it.
  const prepared = await keeper.exclusive(async (): Promise<FirstVisitResult | undefined> => {
    if (keeper.stopped()) return left()
    let served = false
    let why = 'the loader would not serve it'
    try {
      served = await deps.loader.serveLive(read, entry.declaration, keeper.hooks)
    } catch (error) {
      console.error('[first-visit] the app could not be served before its pin', origin, error)
      why = error instanceof Error ? error.message : String(error)
      // What the failed step left on the partition is taken away, so the site really is an ordinary page.
      await deps.loader.endLive(origin).catch(() => {})
    }
    if (!served) {
      noteProblem({ area: 'app-install', summary: 'An app could not be set up to be checked as it loads, so its site stays an ordinary page.', code: 'serve-failed', detail: `${origin} ${why}` })
      host.plain()
      return { outcome: 'failed', reason: `${name} could not be set up to be checked as it loads` }
    }
    keeper.markServed()
    if (keeper.stopped()) return left()
    try {
      try {
        await deps.broker.registerApp(origin, read.manifest)
      } catch (error) {
        console.error('[first-visit] registerApp failed; the app is registered but its version floor was not persisted', origin, error)
      }
      if (keeper.stopped()) return left()
      await applyInstallConsent(deps.broker, origin, read.manifest, entry.ask, entry.under)
      if (entry.ask.outcome === 'accepted') {
        const { capabilities } = entry.ask
        await entry.confirm?.({ capabilities }).catch((error: unknown) => { console.error('[first-visit] the grants could not be confirmed; they are asked about again', origin, error) })
      }
    } catch (error) {
      console.error('[first-visit] the app could not be granted what was accepted', origin, error)
      noteProblem({ area: 'app-install', summary: 'An app could not be granted what was accepted, so its site stays an ordinary page.', code: 'grant-failed', detail: `${origin} ${error instanceof Error ? error.message : String(error)}` })
      await deps.broker.forgetOrigin(origin).catch(() => {})
      await deps.loader.endLive(origin).catch(() => {})
      host.plain()
      return { outcome: 'failed', reason: `${name} could not be granted what was accepted` }
    }
    if (keeper.stopped()) return left()
    // Durable from here: a restart before the pin serves this very root again, checked, and finishes the pin.
    await deps.loader.rememberConsent(read, entry.declaration).catch((error: unknown) => { console.error('[first-visit] the consent could not be kept for a restart', origin, error) })
    return undefined
  })
  if (prepared !== undefined) return prepared

  // Staged before the answer: pinned now, so the reload is served from the pin.
  if (keeper.landed()) await keeper.start()
  // A block that landed meanwhile has the tab and takes the origin away; the tab is not sent into it.
  if (keeper.stopped()) return left()
  // The host answers the tab's load as the shell only once it has been told the shell serves the origin; a bound keeps a host that never says so from holding the person back.
  if (!entry.gone() && deps.hostTold !== undefined) {
    if (!(await deps.hostTold())) console.warn(`[first-visit] the verifier host had not said it was told ${origin} is served when its tab was let in`)
    if (keeper.stopped()) return left()
  }
  if (entry.gone()) host.end()
  else {
    host.enter()
    keeper.enteredTab(host.tab?.())
  }
  console.log(`[orivon] ${origin} is let in as an app`)
  return { outcome: 'entered', background: keeper.start(), keeper }
}

/**
 * An app that was allowed and whose pin never landed (a restart, a download that did not finish), served again as it
 * was allowed: the consented manifest and tree, every file checked, grants as they were saved. Its pin resumes, for that
 * root, when the app is first used. Never the old install path.
 */
async function resumeConsent (deps: FirstVisitDeps, consent: PendingConsent, settling: Set<string>, keepers: Map<string, Keeper>): Promise<boolean> {
  const { read, declaration } = consent
  const origin = read.canonicalOrigin
  const keeper = createKeeper(deps, origin, `${origin}/`, heldOf(read, declaration))
  // Its download holds the origin's queue while it runs, so a page's own hint installs nothing beside it.
  const hooks: LiveHooks = {
    ...keeper.hooks,
    onServed: () => { void outsideOriginQueue(async () => await withOriginQueue(origin, async () => await keeper.start())).then((outcome) => { if (outcome !== 'unfinished') { settling.delete(origin); keepers.delete(origin) } }).catch((error: unknown) => { console.error('[install] outside origin queue failed:', error) }) }
  }
  // A failure leaves the app stopped until a later load serves it, so it is registered all the same.
  const served = await deps.loader.serveLive(read, declaration, hooks).catch((error: unknown) => {
    console.error('[first-visit] a consented app could not be served again', origin, error)
    return true
  })
  if (!served) return false
  keeper.markServed()
  await deps.broker.registerApp(origin, read.manifest).catch((error: unknown) => { console.error('[first-visit] a consented app could not be registered again', origin, error) })
  // Until the app is used and its download has ended, the origin reads as settling: the old install path never sees it.
  settling.add(origin)
  keepers.set(origin, keeper)
  return true
}

/** What the tab's two ways in need of a first visit: whether an origin is one, and running it. */
export interface FirstVisit {
  /** `settling`: let in as an app, with its download still going. `later`: the question was dismissed this run. */
  kindOf: (origin: string) => Promise<'first' | 'declined' | 'known' | 'settling' | 'later'>
  /** Serialised per origin, and judged again when its turn comes: two tabs on one origin ask once. `signal` ends the visit's own reads. */
  run: (origin: string, hintedUrl: string, caller: DialogCaller | undefined, host: SetupHost, signal?: AbortSignal) => Promise<FirstVisitResult>
  /** In the start's tail (`../install/app-install-subsystem.ts`'s `afterWindow`, after the loader has served the pinned apps again and before the gate on web pages opens): serves again every app that was allowed and not yet pinned. Answers how many it served. */
  resume: () => Promise<number>
  /** Why an origin is an app Orivon was never let into: its question was dismissed this run (`later`) or answered with nothing switched on (`declined`). Undefined for every other origin. */
  notLetIn: (origin: string) => 'later' | 'declined' | undefined
  /** The standard codes the manifest of an origin that was not let in declares, as read at the visit that was dismissed or refused this run; undefined when none, or after a restart. */
  declaredBy: (origin: string) => readonly string[] | undefined
  /** Forgets that the question was dismissed or refused, and lets go of the cache a dismissal kept staged: the next visit asks again. False when a refusal could not be forgotten, so nothing will ask. */
  askAgain: (origin: string) => Promise<boolean>
  /** Lets go of everything this run holds for an origin whose data is being deleted: stops its download and any cache a dismissal kept, and makes its next visit a first visit. Returns once nothing of the download can still land. */
  forget: (origin: string) => Promise<void>
}

export interface FirstVisitOptions {
  readonly deps: FirstVisitDeps
  /** True for an origin the first visit never applies to: a local file, a loopback or developer origin, anything not https. */
  readonly untouched: (origin: string) => boolean
  /** The shell serves the origin, from its pin or from the verifier. */
  readonly servedFromCache: (origin: string) => boolean
}

/** Two references to a tab are one tab when they name the same window and tab id, whatever the objects holding them. */
const sameTab = (a: object | undefined, b: object): boolean => a !== undefined && Object.entries(b).every(([key, value]) => (a as Record<string, unknown>)[key] === value)

export function createFirstVisit (options: FirstVisitOptions): FirstVisit {
  const { deps } = options
  const settling = new Set<string>()
  /** The keeper behind each settling origin: its download is stopped when the origin is forgotten. */
  const keepers = new Map<string, Keeper>()
  /** Origins whose question was dismissed this run, with the cache each kept staged. Nothing of this is written down. */
  const notNow = new Map<string, Keeper | undefined>()
  /** The codes each origin that was not let in declared, from the visit that read its manifest. */
  const declares = new Map<string, readonly string[]>()
  /** The visits running, by origin and tab: a reload or the page's own hint in a tab that is already being asked is the same visit. */
  const running: Array<{ origin: string, tab: object | undefined }> = []

  async function kindOf (origin: string): Promise<'first' | 'declined' | 'known' | 'settling' | 'later'> {
    if (settling.has(origin)) return 'settling'
    if (notNow.has(origin)) return 'later'
    if (options.untouched(origin) || deps.broker.app.isRegisteredSync(origin) || options.servedFromCache(origin)) return 'known'
    return visitKind({
      registered: false,
      pinned: await deps.loader.pinFor(origin) !== null,
      versionFloor: await deps.broker.versionFloorFor(origin),
      declined: deps.declined.has(origin)
    })
  }

  async function run (origin: string, hintedUrl: string, caller: DialogCaller | undefined, host: SetupHost, signal?: AbortSignal): Promise<FirstVisitResult> {
    const canonical = originFromUrl(hintedUrl)
    if (canonical === null || canonical !== origin) return await runFirstVisit(deps, origin, hintedUrl, caller, host, signal)
    const tab = host.tab?.()
    if (tab !== undefined && running.some((visit) => visit.origin === origin && sameTab(visit.tab, tab))) return { outcome: 'duplicate' }
    const way = deps.wayOf?.(caller)
    if (way === 'unknown') { host.end(); return { outcome: 'left' } }
    const mine = { origin, tab }
    running.push(mine)
    return await keepingAs(way, (asked) => asked === origin && deps.keepsOwnRoute?.(origin) !== true, async () => await withOriginQueue(origin, async () => {
      const kind = await kindOf(origin)
      if (kind !== 'first') return { outcome: kind }
      const result = await runFirstVisit(deps, origin, hintedUrl, caller, host, signal)
      if (result.outcome === 'later') { notNow.set(origin, result.keeper); deps.changed?.() }
      if (result.outcome === 'later' || (result.outcome === 'plain' && result.why === 'denied')) {
        if (result.declares === undefined) declares.delete(origin)
        else declares.set(origin, result.declares)
      }
      if (result.outcome === 'entered') {
        // The download holds the origin's queue after the visit has returned, so nothing installs the same files beside it.
        // An app whose download did not finish stays settling for the run: the ordinary install path, which checks no
        // file, never takes it over; its consent is kept, and the next start serves it again.
        settling.add(origin)
        if (result.keeper !== undefined) keepers.set(origin, result.keeper)
        void outsideOriginQueue(async () => await withOriginQueue(origin, async () => await result.background)).then((outcome) => { if (outcome !== 'unfinished') { settling.delete(origin); keepers.delete(origin) } }).catch((error: unknown) => { console.error('[install] outside origin queue failed:', error) })
      }
      return result
    })).finally(() => { running.splice(running.indexOf(mine), 1) })
  }

  async function resume (): Promise<number> {
    let resumed = 0
    for (const consent of await deps.loader.pendingConsents()) {
      const origin = consent.read.canonicalOrigin
      if (options.untouched(origin) || deps.broker.app.isRegisteredSync(origin) || settling.has(origin)) continue
      if (await resumeConsent(deps, consent, settling, keepers)) resumed++
    }
    return resumed
  }

  function notLetIn (origin: string): 'later' | 'declined' | undefined {
    if (notNow.has(origin)) return 'later'
    return deps.declined.has(origin) && !deps.broker.app.isRegisteredSync(origin) ? 'declined' : undefined
  }

  async function askAgain (origin: string): Promise<boolean> {
    // On the origin's queue, so a visit that starts meanwhile never has its staged files discarded by the old one's cache.
    return await withOriginQueue(origin, async () => {
      const kept = notNow.get(origin)
      // The dismissal kept its staged cache for the run; the visit that follows stages its own.
      await kept?.cancel()
      notNow.delete(origin)
      declares.delete(origin)
      const forgotten = !deps.declined.has(origin) || deps.declined.remove(origin)
      deps.changed?.()
      return forgotten
    })
  }

  async function forget (origin: string): Promise<void> {
    const keepersOf = [keepers.get(origin), notNow.get(origin)]
    settling.delete(origin)
    notNow.delete(origin)
    declares.delete(origin)
    keepers.delete(origin)
    for (const keeper of keepersOf) await keeper?.cancel()
  }

  return { kindOf, run, resume, notLetIn, declaredBy: (origin) => declares.get(origin), askAgain, forget }
}
