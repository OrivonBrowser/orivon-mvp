// An integration a site runs for itself alone, with no install: the integrations of its manifest marked `onTheFly` that answer a
// code the browser has nobody for. The person chooses one in the missing-provider sheet; the choice is remembered for the site, and
// the integration's host starts when the person presses Continue (`startChosen`) or on the first call of the site, whichever comes
// first, and ends with the site's last page. Nothing here answers anyone but the site (and its own on-the-fly integrations): `providersFor` is the one
// door the router reads, and it hands a provider out only to a caller in the choice's scope. No Electron: the loader, the pool, the page count and the bundle store come in as functions.
import { contentCid } from '../../broker/policy/pin.js'
import { integrationPrincipal, parsePrincipal, type Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { Integration, ProtocolIntegration } from '../../contracts/index.js'
import { idleMsFor } from '../../integrations/lifetime.js'
import { providesOf, usesOf } from '../../integrations/dependency-graph.js'
import { reachesNode } from './declared-sockets.js'
import type { FirstManifestApp } from '../../loader/index.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { declarationHashOf, effectiveHosting } from '../../loader/manifest/integrations.js'
import type { PageTracker } from '../children/page-tracker.js'
import type { HostSpec } from '../integration-host/host-pool.js'
import type { CodeProvider } from '../standards/standard-router.js'
import { checkDeclaration } from './install-plan.js'
import type { DeclarationContext } from './install-plan.js'
import type { Refusal } from './install-refusals.js'
import { protocolSummaryOf } from './protocol-on-the-fly.js'
import type { ScoreLevel } from './catalogue-service.js'
import type { IntegrationBundles } from './integration-bundles.js'
import type { OnTheFlyChoice, OnTheFlyChoices } from './on-the-fly-choices.js'

/** What the sheet offers for one declaration of the site. `level` is the site's Web3 Score level: null when it is not rated, undefined when it is not known. */
export interface OnTheFlyOffer {
  readonly declarationId: string
  readonly declarationHash: string
  readonly name: string
  readonly codes: readonly string[]
  readonly keys?: readonly string[]
  readonly level: ScoreLevel | null | undefined
  /** What a protocol declaration says of the addresses it serves: the schemes, and the words and names rule of each. */
  readonly protocol?: Pick<ProtocolIntegration, 'schemes' | 'followsNames' | 'loadingScreen'> & { readonly reachesNode?: true }
}

export interface OnTheFlyDeps {
  readonly choices: OnTheFlyChoices
  /** The manifest the site's name leads to now, read through the loader; undefined for a site that is not a Web3site or cannot be read. */
  readonly read: (origin: string) => Promise<FirstManifestApp | undefined>
  /** The root the site's pages are served from now (its pinned root), or undefined when none is known; a host runs only for pages that loaded the files it runs from. */
  readonly servedRoot: (origin: string) => Promise<string | undefined>
  /** `checkDeclaration` over the registry as it is now: every reason the declaration may not run for its site. */
  readonly check: (declaration: Integration, origin: string) => readonly Refusal[]
  /** Whether the person installed this integration: an installed one answers for the whole browser, and is never run on the fly beside itself. */
  readonly isInstalled: (principal: Principal) => boolean
  /** Whether `isInstalled` holds the principal for a record this build cannot read alone, not an installed row: the site's own copy does not run, and `held` is told. */
  readonly isKept?: (principal: Principal) => boolean
  /**
   * Whether `isKept` holds the principal for a record that names its site. The forgets of a Delete and of Clear data leave the choice and the grants of that one alone,
   * as they leave the record's own, and take those of an integration only a record naming no site holds: that record is no site's, and keeps all of them from running.
   * Absent, it is `isKept`: a caller that cannot tell which record holds a principal leaves what it holds alone.
   */
  readonly isKeptByName?: (principal: Principal) => boolean
  /** Told each time a record this build cannot read is what keeps an integration of `origin` from running on the fly (`isKept` holds `principal` and the site declares it): the receiver says so to the log and the report, once. */
  readonly held?: (origin: string, principal: Principal) => void
  readonly pages: Pick<PageTracker, 'countAt' | 'onceEmpty'>
  /** The store the site's files are held in while its integration runs: the loader's own fetch, verify and pin, apart from the bundles of installed integrations. */
  readonly bundles: Pick<IntegrationBundles, 'stage' | 'hasFetched' | 'pin' | 'bundleStorageFor' | 'release'>
  /** Ends the host of `principal`: stopped, its exit awaited, its session cleared. */
  readonly endHost: (principal: Principal) => Promise<void>
  /** Ends the code grants the principal was given this time; the ones it was given to keep stay. */
  readonly endVisit: (principal: Principal) => void
  /** Takes back everything the broker holds for the principal, the grants it was given to keep included. */
  readonly forgetGrants: (principal: Principal) => void
  /** What the site let this integration use of an Account ends when the person installs it: the installed one answers every site, and the answer was given for this one. */
  readonly dropAccountUse?: (principal: Principal) => void
  /** The integrations a site let use an Account now, running or not: an install made while the host was not running still ends the grant. */
  readonly accountUseOf?: () => readonly Principal[]
  /** The provider that answers for a choice, over the channel of its host. */
  readonly providerFor: (choice: OnTheFlyChoice) => CodeProvider
  /** Starts the host of `principal` as a call of its site does (`prepare`, then the pool): what `startChosen` runs. Absent, a choice starts nothing until the site's first call. */
  readonly start?: (principal: Principal) => Promise<void>
  /** What the page of a declaration may provide: each code it declares with the functions the browser lets a page answer. The host fails closed without it. */
  readonly provides: (declaration: Integration) => NonNullable<HostSpec['provides']>
  readonly levelOf: (origin: string) => Promise<ScoreLevel | null | undefined>
  readonly log?: (message: string) => void
}

export interface OnTheFly {
  /** The integrations of `origin` the person could run on the fly for `code`, in the order the manifest lists them. Empty while the site has no page open. */
  offersFor: (origin: string, code: string) => Promise<readonly OnTheFlyOffer[]>
  /** Remembers the choice of `offer` for `origin`. False when the store did not keep it (the file is left as it is, holds an entry for the site that this build cannot read, or a forget of the site's choices is not finished): the choice then does not stand, and whoever asked must say so; `refused` is told why. */
  choose: (origin: string, offer: OnTheFlyOffer, refused?: (why: string) => void) => boolean
  /** Starts the host of the integration just chosen, so the site's next call finds it starting or running. Never throws or waits: a failed start is logged once and the next call starts the host as it would have. */
  startChosen: (origin: string, declarationId: string) => void
  /** Whether the person's choice of `declarationId` for `origin` is kept for exactly the declaration `declarationHash` stands for. */
  chosen: (origin: string, declarationId: string, declarationHash: string) => boolean
  /**
   * The providers `caller` is given for the module code `moduleCode`: only a caller in the scope of a choice (the site, and its own on-the-fly integrations) is given one,
   * and only for what no browser-wide provider answers. `wide` says whether one does, for the key given (a namespace or record type) or for the code alone.
   */
  providersFor: (moduleCode: string, caller: Principal | undefined, wide: (key: string | undefined) => boolean) => readonly CodeProvider[]
  /** Reads the manifest, checks the declaration again and fetches the site's files; the host is started after this and only while the site has a page. Rejects when the integration cannot run now. */
  prepare: (principal: Principal) => Promise<void>
  /** What starts the host of `principal`, or null when none is prepared. */
  hostSpecOf: (principal: Principal) => HostSpec | null
  /** What the pinned declaration of a running on-the-fly integration provides and uses, and whether it reaches a program on this computer (`reachesNode`). */
  declaredOf: (principal: Principal) => { readonly provides: readonly string[], readonly uses: readonly string[], readonly reachesNode: boolean } | undefined
  /** What the site runs for itself under `principal` now, or undefined when none runs (or the person installed it, which answers for the whole browser instead). */
  runningOf: (principal: Principal) => RunningOnTheFly | undefined
  /** Ends what an installed integration now answers for: its on-the-fly choice and host. */
  reconcile: () => Promise<void>
  /** Ends every running host whose declaration the checks refuse now (turned off by Orivon, a gate that closed), with its site still open. The choice stays: the next call answers why. */
  recheck: () => Promise<void>
  /** Forgets the site's choices and ends its hosts. */
  forget: (origin: string) => Promise<void>
  /** Forgets the choice of one integration of a site, at once: no host is ended, since a record this build cannot read held it and nothing of it ever ran. */
  forgetChoice: (principal: Principal) => void
  /** The integrations of a site the person chose to run on the fly, as the principals they run as. */
  principalsOf: (origin: string) => readonly Principal[]
  /** Every site with a choice. */
  sites: () => readonly string[]
  /** Forgets every choice and ends every host. */
  forgetAll: () => Promise<void>
  /** Ends every host and keeps the choices. */
  endAll: () => Promise<void>
}

/** The facts of a running integration the browser reads to decide what it may use: the site it runs for, the declaration it runs, its name and its first code. */
export interface RunningOnTheFly {
  readonly origin: string
  readonly declarationHash: string
  readonly name: string
  readonly code: string
}

interface Running {
  readonly origin: string
  readonly declarationHash: string
  /** The root the host's files came from. */
  readonly root: string | undefined
  readonly declaration: Integration
  readonly spec: HostSpec
  unwatch: () => void
}

/** The failure to throw of those a forget collected: one that was not written down ahead of one that was (`owed`), since a Delete or a clear told "written down" must not hide a part that failed. */
const reported = (failures: readonly unknown[]): unknown => failures.find((each) => (each as { owed?: unknown } | null)?.owed !== true) ?? failures[0]

/** The `check` of a site's declaration: `checkDeclaration` for the site's canonical origin, over the registry and standards as they are when it is asked. */
export function declarationCheck (context: () => Omit<DeclarationContext, 'origin'>): OnTheFlyDeps['check'] {
  return (declaration, origin) => checkDeclaration(declaration, { ...context(), origin, onTheFly: true })
}

const unavailable = (why: string): Error => new Error(`the integration cannot run now: ${why}`)

/** How long the sheet waits for the site's Web3 Score before it offers the integration without one: the sheet itself gives a source three seconds. */
export const SCORE_WAIT_MS = 1500

/** The level the lookup settles on within `SCORE_WAIT_MS`; undefined, which the sheet reads as unknown, when it fails or is slower. */
async function scoreWithin (lookup: Promise<ScoreLevel | null | undefined>): Promise<ScoreLevel | null | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(resolve, SCORE_WAIT_MS, undefined) })
  try {
    return await Promise.race([lookup.catch(() => undefined), late])
  } finally {
    clearTimeout(timer)
  }
}

export function createOnTheFly (deps: OnTheFlyDeps): OnTheFly {
  const log = deps.log ?? (() => {})
  const running = new Map<Principal, Running>()
  /** Providers are made once for a choice; a choice made again for a changed declaration makes a new one. */
  const providers = new Map<Principal, { readonly hash: string, readonly provider: CodeProvider }>()
  /** One thing at a time for a site: a start never runs between the checks and the end of another. */
  const tails = new Map<string, Promise<unknown>>()

  function inTurn<T> (origin: string, run: () => Promise<T>): Promise<T> {
    const result = (tails.get(origin) ?? Promise.resolve()).then(run)
    const tail = result.catch(() => undefined)
    tails.set(origin, tail)
    // orivon:floating-ok -- `tail` never rejects, and the callback only reads and deletes from a map
    void tail.then(() => { if (tails.get(origin) === tail) tails.delete(origin) })
    return result
  }

  /** The site a caller speaks for: the site itself, or one of its own on-the-fly integrations. Never an installed integration, never the browser. */
  function scopeOf (caller: Principal | undefined): string | undefined {
    const parsed = caller === undefined ? null : parsePrincipal(caller)
    if (parsed?.kind === 'site') return parsed.origin
    if (parsed?.kind !== 'integration' || caller === undefined) return undefined
    return deps.choices.get(parsed.origin, parsed.declarationId) !== undefined && !deps.isInstalled(caller) ? parsed.origin : undefined
  }

  /** `deps.isInstalled`, telling `deps.held` when what holds the principal is a record this build cannot read: the site's own copy does not run then, and the person is told why. */
  function installedFor (origin: string, principal: Principal): boolean {
    if (!deps.isInstalled(principal)) return false
    if (deps.isKept?.(principal) === true) deps.held?.(origin, principal)
    return true
  }

  function providerOf (choice: OnTheFlyChoice, principal: Principal): CodeProvider {
    const kept = providers.get(principal)
    if (kept?.hash === choice.declarationHash) return kept.provider
    const provider = deps.providerFor(choice)
    providers.set(principal, { hash: choice.declarationHash, provider })
    return provider
  }

  async function endPrincipal (principal: Principal): Promise<void> {
    const held = running.get(principal)
    running.delete(principal)
    held?.unwatch()
    try {
      await deps.endHost(principal)
    } finally {
      deps.endVisit(principal)
    }
    if (held !== undefined && ![...running.values()].some((other) => other.origin === held.origin)) await deps.bundles.release(held.origin)
  }

  async function endOrigin (origin: string): Promise<void> {
    const principals = [...running].filter(([, held]) => held.origin === origin).map(([principal]) => principal)
    const failures: unknown[] = []
    for (const principal of principals) {
      try {
        await inTurn(origin, async () => { await endPrincipal(principal) })
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }

  async function startFor (principal: Principal, origin: string, declarationId: string): Promise<void> {
    const choice = deps.choices.get(origin, declarationId)
    if (choice === undefined) throw unavailable('it was not chosen')
    if (installedFor(origin, principal)) throw unavailable(deps.isKept?.(principal) === true ? 'a record this version of Orivon cannot read holds it' : 'it was not chosen')
    // A call still in flight when the last page closes would start a host nothing ends: nothing starts for a site with no page.
    if (deps.pages.countAt(origin) === 0) throw unavailable('its site has no page open')
    const held = running.get(principal)
    const served = await deps.servedRoot(origin)
    if (held?.declarationHash === choice.declarationHash) {
      if (served !== undefined && held.root !== undefined && served !== held.root) throw unavailable('its page loaded other files')
      // A host that is running is not trusted for what was true when it started: a call checks the declaration as it is now.
      const refusals = deps.check(held.declaration, origin)
      if (refusals.length > 0) {
        await endPrincipal(principal)
        throw unavailable(refusals[0]?.words ?? 'it is refused now')
      }
      return
    }
    const read = await deps.read(origin)
    if (read === undefined) throw unavailable('its site cannot be read')
    // A page that loaded one root is never answered by a host running the files of another.
    if (served !== undefined && contentCid(read.content) !== undefined && served !== contentCid(read.content)) throw unavailable('its page loaded other files')
    const declaration = read.manifest.integrations?.find((candidate) => candidate.id === declarationId)
    // A site that declares it differently has not been chosen: the choice is forgotten, and the sheet asks again.
    if (declaration === undefined || declarationHashOf(declaration) !== choice.declarationHash) {
      deps.choices.forget(origin, declarationId)
      if (held !== undefined) await endPrincipal(principal)
      throw unavailable('its site declares it differently now')
    }
    const refusals = deps.check(declaration, origin)
    if (declaration.onTheFly !== true || effectiveHosting(declaration) !== 'page' || refusals.length > 0) throw unavailable(refusals[0]?.words ?? 'it is not one that runs on the fly')
    // A host chosen again for a declaration that changed starts over, from the files the name leads to now.
    if (held !== undefined) await endPrincipal(principal)
    const entry = declaration.entry === undefined ? null : entryCanonicalPath(origin, declaration.entry)
    if (entry === null) throw unavailable('it has no page to run')
    const staged = await deps.bundles.stage(read, `${origin}/`)
    if (!staged.ok) throw unavailable(`its files cannot be fetched (${staged.reason})`)
    if (!deps.bundles.hasFetched(staged, declaration.entry ?? '')) {
      await staged.discard()
      throw unavailable('its page is not among its files')
    }
    const pinned = await deps.bundles.pin(staged)
    if (!pinned.ok) {
      await staged.discard()
      throw unavailable(pinned.reason)
    }
    const spec: HostSpec = {
      principal,
      origin,
      declarationId,
      kind: 'on-the-fly',
      allowedInPrivate: true,
      background: false,
      egress: false,
      tunnel: false,
      idleMs: idleMsFor(declaration),
      provides: deps.provides(declaration),
      entryUrl: `${origin}${entry}`,
      source: { storage: deps.bundles.bundleStorageFor(origin), bundleHash: pinned.bundleHash }
    }
    // The page may have closed while the files were fetched.
    if (deps.pages.countAt(origin) === 0) {
      await deps.bundles.release(origin)
      throw unavailable('its site has no page open')
    }
    // Forgotten while the files were fetched: nothing may keep running for a choice that is gone.
    if (deps.choices.get(origin, declarationId)?.declarationHash !== choice.declarationHash) {
      await deps.bundles.release(origin)
      throw unavailable('it was not chosen')
    }
    running.set(principal, { origin, declarationHash: choice.declarationHash, root: contentCid(read.content), declaration, spec, unwatch: deps.pages.onceEmpty(origin, () => {
      inTurn(origin, async () => { await endPrincipal(principal) }).catch((error: unknown) => { log(`[on-the-fly] ending ${principal} with its site's last page failed: ${String(error)}`) })
    }) })
  }

  async function endAll (): Promise<void> {
    const failures: unknown[] = []
    for (const origin of new Set([...running.values()].map((held) => held.origin))) {
      try {
        await endOrigin(origin)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }

  const keptByName = (principal: Principal): boolean => (deps.isKeptByName ?? deps.isKept)?.(principal) === true

  /** Whether the integration a choice stands for is held by a record this build cannot read that names its site, so the choice is not the site's own copy to forget. */
  const keptChoice = (origin: string, choice: { readonly declarationId: string }): boolean => {
    const principal = integrationPrincipal(origin, choice.declarationId)
    return principal !== null && keptByName(principal)
  }

  /** Whether a forget leaves the grants of `principal` alone: an installed integration answers for itself, and so does one a record naming its site holds. */
  const leavesGrants = (principal: Principal): boolean => deps.isInstalled(principal) && (deps.isKept?.(principal) !== true || keptByName(principal))

  /**
   * Forgets the site's choices, ends its hosts and takes back every grant its integrations were given, whatever fails first being reported once the rest was tried.
   * What a record this build cannot read names stays as the record has it: its choice and its grants are not the site's own copy to forget. While the file of the
   * choices is left as it is, the integrations it holds for the site are not known, so the grants of those that run are taken back and the store owes the rest
   * (`released`); the forget of the choices is then reported as unfinished.
   */
  async function forget (origin: string): Promise<void> {
    const choices = deps.choices.ofSite(origin)
    const principals = new Set<Principal>([
      ...choices.flatMap((choice) => integrationPrincipal(origin, choice.declarationId) ?? []),
      ...[...running].flatMap(([principal, held]) => held.origin === origin ? [principal] : [])
    ])
    const failures: unknown[] = []
    try {
      if (choices.some((choice) => keptChoice(origin, choice))) {
        for (const choice of choices) if (!keptChoice(origin, choice)) deps.choices.forget(origin, choice.declarationId)
      } else {
        deps.choices.forget(origin)
      }
    } catch (error) {
      failures.push(error)
    }
    try {
      // A start in flight finishes first, so the end below sees it.
      await inTurn(origin, async () => {})
      await endOrigin(origin)
    } catch (error) {
      failures.push(error)
    }
    for (const principal of principals) {
      providers.delete(principal)
      if (leavesGrants(principal)) continue
      try {
        deps.forgetGrants(principal)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw reported(failures)
  }

  return {
    async offersFor (origin, code) {
      const wanted = moduleCodeOf(code)
      if (wanted === undefined || deps.pages.countAt(origin) === 0) return []
      const read = await deps.read(origin)
      if (read === undefined) return []
      const offers: OnTheFlyOffer[] = []
      let level: ScoreLevel | null | undefined
      for (const declaration of read.manifest.integrations ?? []) {
        const principal = integrationPrincipal(origin, declaration.id)
        const codes = providesOf(declaration).filter((provided) => moduleCodeOf(provided) === wanted)
        if (principal === null || declaration.onTheFly !== true || effectiveHosting(declaration) !== 'page' || codes.length === 0 || installedFor(origin, principal)) continue
        if (deps.check(declaration, origin).length > 0) continue
        level ??= await scoreWithin(deps.levelOf(origin))
        offers.push({
          declarationId: declaration.id,
          declarationHash: declarationHashOf(declaration),
          name: declaration.name,
          codes: providesOf(declaration),
          ...(declaration.type === 'name-resolution' ? { keys: declaration.namespaces } : {}),
          ...(declaration.type === 'protocol' ? { protocol: protocolSummaryOf(declaration) } : {}),
          level
        })
      }
      return offers
    },

    choose (origin, offer, refused) {
      return deps.choices.put({ origin, declarationId: offer.declarationId, declarationHash: offer.declarationHash, name: offer.name, codes: offer.codes, ...(offer.keys === undefined ? {} : { keys: offer.keys }) }, refused)
    },

    startChosen (origin, declarationId) {
      const principal = integrationPrincipal(origin, declarationId)
      if (principal !== null) deps.start?.(principal).catch((error: unknown) => { log(`[on-the-fly] ${principal} did not start when it was chosen, so the site's next call starts it: ${error instanceof Error ? error.message : String(error)}`) })
    },

    chosen: (origin, declarationId, declarationHash) => deps.choices.get(origin, declarationId)?.declarationHash === declarationHash,

    providersFor (moduleCode, caller, wide) {
      const origin = scopeOf(caller)
      if (origin === undefined || deps.pages.countAt(origin) === 0) return []
      return deps.choices.ofSite(origin).flatMap((choice) => {
        const principal = integrationPrincipal(origin, choice.declarationId)
        if (principal === null || installedFor(origin, principal) || !choice.codes.some((code) => moduleCodeOf(code) === moduleCode)) return []
        const provider = providerOf(choice, principal)
        if (choice.keys === undefined) return wide(undefined) ? [] : [provider]
        // Per (code, key): a key the browser has a provider for stays with it, even while that provider is failing.
        const open = choice.keys.filter((key) => !wide(key))
        return open.length === 0 ? [] : [{ ...provider, keys: open, call: (code, fn, args, context) => provider.call(code, fn, args, context) }]
      })
    },

    prepare: async (principal) => {
      const parsed = parsePrincipal(principal)
      if (parsed?.kind !== 'integration') throw unavailable('it is not an integration')
      await inTurn(parsed.origin, async () => { await startFor(principal, parsed.origin, parsed.declarationId) })
    },

    hostSpecOf: (principal) => running.get(principal)?.spec ?? null,

    declaredOf: (principal) => {
      const held = running.get(principal)
      return held === undefined ? undefined : { provides: providesOf(held.declaration), uses: usesOf(held.declaration).map((use) => use.code), reachesNode: reachesNode(held.declaration) }
    },

    runningOf: (principal) => {
      const held = running.get(principal)
      if (held === undefined || deps.isInstalled(principal)) return undefined
      return { origin: held.origin, declarationHash: held.declarationHash, name: held.declaration.name, code: providesOf(held.declaration)[0] ?? '' }
    },

    async reconcile () {
      const kept = (principal: Principal): boolean => deps.isKept?.(principal) === true
      for (const principal of deps.accountUseOf?.() ?? []) if (deps.isInstalled(principal) && !kept(principal)) deps.dropAccountUse?.(principal)
      for (const principal of [...running.keys()]) {
        if (!deps.isInstalled(principal)) continue
        const parsed = parsePrincipal(principal)
        if (parsed?.kind !== 'integration') continue
        // What a record this build cannot read names is not the site's own copy to forget: the copy stops running and its choice and Account grant stay.
        if (!kept(principal)) {
          deps.dropAccountUse?.(principal)
          deps.choices.forget(parsed.origin, parsed.declarationId)
        }
        await inTurn(parsed.origin, async () => { await endPrincipal(principal) })
      }
    },

    async recheck () {
      const failures: unknown[] = []
      for (const [principal, held] of [...running]) {
        if (deps.check(held.declaration, held.origin).length === 0) continue
        try {
          // Read again in its turn: a start that ran in between may have replaced the host.
          await inTurn(held.origin, async () => { if (running.get(principal) === held) await endPrincipal(principal) })
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length > 0) throw failures[0]
    },

    forget,

    forgetChoice (principal) {
      const parsed = parsePrincipal(principal)
      if (parsed?.kind !== 'integration') return
      deps.choices.forget(parsed.origin, parsed.declarationId)
      providers.delete(principal)
    },

    principalsOf: (origin) => deps.choices.ofSite(origin).flatMap((each) => integrationPrincipal(origin, each.declarationId) ?? []),
    sites: () => deps.choices.sites(),

    async forgetAll () {
      const failures: unknown[] = []
      for (const origin of new Set([...deps.choices.sites(), ...[...running.values()].map((held) => held.origin)])) {
        try {
          await forget(origin)
        } catch (error) {
          failures.push(error)
        }
      }
      try {
        // A choice that a record this build cannot read holds stays, as in each site above.
        const keptLeft = deps.choices.sites().some((origin) => deps.choices.ofSite(origin).some((choice) => keptChoice(origin, choice)))
        if (!keptLeft) deps.choices.forgetAll()
      } catch (error) {
        failures.push(error)
      }
      if (failures.length > 0) throw reported(failures)
    },

    endAll
  }
}
