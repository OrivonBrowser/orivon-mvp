// Publishes ctx.onTheFly: the integrations a site runs for itself alone, closed over this process's one loader, broker, standards, pool
// of hosts and page tracker, with the site's files held in a store of their own that is emptied at every start and every quit. Their
// choices live in a file of their own in the profile and in memory only in a private session. Kept apart from `on-the-fly.ts`, which
// stays free of Electron.
//
// Must be listed after loaderSubsystem, brokerIpcSubsystem, standardsSubsystem, integrationsSubsystem, integrationHostSubsystem and childrenSubsystem.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { contentCid } from '../../broker/policy/pin.js'
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { electronFetch } from '../../loader/electron/fetch.js'
import { BoundedNotes, noteProblem } from '../diagnostics/problem-hook.js'
import { electronResolveSite } from '../../loader/electron/resolve.js'
import { hostCodesOf, providesOf } from '../../integrations/dependency-graph.js'
import { pageTracker } from '../children/children-subsystem.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { IntegrationChannel } from '../integration-host/channel.js'
import { hostLabel } from '../integration-host/host-label.js'
import { functionsAnsweredBy, hostProvides } from '../integration-host/installed-host-spec.js'
import { onTheFlySkipsHostingCheck } from '../dev/dev-on-the-fly.js'
import { publishOnTheFly } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { groupsProvided, hostedChannelsOf, ownRouteOnly } from '../standards/hosted-providers.js'
import { createIntegrationProvider } from '../standards/integration-provider.js'
import { forgetGrantsWithoutRows } from './grants-without-rows.js'
import { holdsPrincipal, keptByNamedRecord, keptPrincipal } from './held-principal.js'
import { Ordinals, numbered } from './kept-words.js'
import { createIntegrationBundles } from './integration-bundles.js'
import { createOnTheFly, declarationCheck } from './on-the-fly.js'
import { createOnTheFlyChoices } from './on-the-fly-choices.js'
import { onTheFlySinks } from './on-the-fly-sinks.js'
import { installProtocolScopes } from './protocol-scope-wiring.js'
import { withProtocolScopes } from './protocol-on-the-fly.js'
import { protocolScopes } from '../verifier/protocol-scopes-store.js'
import { INTEGRATIONS_DIR } from './stored-file.js'

const BUNDLES_DIR = 'on-the-fly-bundles'
const CHOICES_FILE = 'on-the-fly.json'

/** The words a report carries when a record this version cannot read keeps a site from running an integration for itself: fixed, since a report names no site. */
export const ON_THE_FLY_HELD = 'An integration a site offers to run for itself is held back by a record this version of Orivon cannot read.'

let leave: (() => Promise<void>) | undefined

export const onTheFlySubsystem: Subsystem = {
  name: 'on-the-fly',
  afterReady: async (ctx) => {
    const { integrations, loader, standards, broker } = ctx
    if (integrations === undefined || loader === undefined || standards === undefined || broker === undefined) {
      console.error('[integrations] a site\'s own integrations are not available: the loader, the broker, the standards or the registry of integrations did not start')
      return
    }
    const userData = ctx.app.getPath('userData')
    const root = join(userData, INTEGRATIONS_DIR, BUNDLES_DIR)
    // Every line this part says goes through these two sinks (the bundles' included): a private session's lines name no site.
    const { warn, failed } = onTheFlySinks(ctx.privateSession)
    // What a run that did not end left behind is files of a site nobody chose to keep.
    await rm(root, { recursive: true, force: true })
    leave = async () => { await rm(root, { recursive: true, force: true }) }
    // No record names a bundle here, so a newer pin replaces the tree it finds.
    const bundles = createIntegrationBundles({ userData, root, fetch: electronFetch, resolve: electronResolveSite, now: () => Date.now(), named: () => new Set(), log: warn })
    // Nothing is written to the profile from a private window: its choices end with it.
    // A forget owed while the file could not be read is made once it can, and the grants of the integrations it takes out go with it.
    const released = (origin: string, declarationIds: readonly string[]): void => {
      for (const id of declarationIds) {
        const principal = integrationPrincipal(origin, id)
        if (principal !== null && !holdsPrincipal(integrations, principal)) broker.use.forgetPrincipal(principal)
      }
    }
    const choices = createOnTheFlyChoices(ctx.privateSession ? null : join(userData, INTEGRATIONS_DIR, CHOICES_FILE), undefined, { released })
    // The grants the broker holds for an integration no row lists (an install whose take-back failed left them) are taken back once the installs in hand are done, and never those of an integration a site was chosen to run on the fly.
    // Not waited for: an install that waits for the person gives its turn up, and the start does not wait for one that is slow.
    // A site whose choices this build cannot read whole (the file is left as it is, or holds an entry or an item it cannot read) chooses what it cannot tell: its principals stay.
    const chosenToRun = (principal: Principal): boolean => {
      const parsed = parsePrincipal(principal)
      if (parsed?.kind !== 'integration') return false
      return !choices.readsWholeFor(parsed.origin) || choices.ofSite(parsed.origin).some((choice) => integrationPrincipal(choice.origin, choice.declarationId) === principal)
    }
    ctx.integrationInstall?.betweenInstalls(async () => await forgetGrantsWithoutRows({ integrations, use: broker.use, broker, onTheFly: chosenToRun, log: warn }))
      .catch((error: unknown) => { failed('[integrations] the grants of integrations that no row lists were not looked at:', error) })
    const strike = (principal: Principal, reason: string): void => {
      const lifetime = ctx.integrationHost?.lifetime
      if (lifetime === undefined) warn(`[integration-host] ${principal}: ${reason}`)
      else lifetime.strike(principal, 'malformed', reason)
    }

    // The log and the report hear of a held integration once each, however many calls of the site it keeps from running.
    const logged = new BoundedNotes()
    // What the route decided for a call is said once, not at every call.
    const saidOnce = (line: string): void => { logged.once(line, () => { console.warn(line); return line }) }
    const reported = new BoundedNotes()
    const numbers = new Ordinals()
    const held = (origin: string, principal: Principal): void => {
      logged.once(principal, () => {
        // The principal holds the site's origin: a private session's line says no more of the site than the label does.
        warn(`[integrations] ${principal} does not run on the fly${ctx.privateSession ? '' : ` for ${origin}`}: a record of installed.json or grants.json that this version cannot read holds it`)
        return 'logged'
      })
      reported.once(principal, () => noteProblem({ area: 'integration', summary: numbered(ON_THE_FLY_HELD, numbers.of(principal)), code: 'on-the-fly-held', detail: `${hostLabel(principal, ctx.privateSession)} is held by a record this version cannot read` }))
    }

    // The files and the declaration are fetched and checked before the host may start; the channel hub exists once the standards are installed.
    // One path for a call and for the start the person's choice begins: the host a call finds starting is the one that start made.
    const channelOf = async (principal: Principal): Promise<IntegrationChannel> => {
      await onTheFly.prepare(principal)
      const hub = hostedChannelsOf(standards)
      if (hub === undefined) throw new Error('the integration host is not available')
      return await hub.channelFor(principal)
    }

    const onTheFly = withProtocolScopes(createOnTheFly({
      choices,
      servedRoot: async (origin) => contentCid((await loader.pinFor(origin))?.content),
      read: async (origin) => {
        const read = await loader.readManifest(`${origin}/`)
        return read.kind === 'app' ? read : undefined
      },
      check: declarationCheck(() => ({
        entries: integrations.entries(),
        standards: { view: standards.view, providers: standards.providers },
        revocationFor: integrations.revocationFor,
        ...(onTheFlySkipsHostingCheck() ? { skipRunnableGate: true } : {})
      })),
      isInstalled: (principal) => holdsPrincipal(integrations, principal),
      isKept: (principal) => keptPrincipal(integrations, principal),
      isKeptByName: (principal) => keptByNamedRecord(integrations, principal),
      held,
      pages: pageTracker,
      bundles,
      start: async (principal) => { await channelOf(principal) },
      endHost: async (principal) => { await ctx.integrationHost?.end(principal, 'on-the-fly') },
      endVisit: (principal) => {
        broker.use.endIntegrationVisit(principal)
        walletServices()?.accountSpecific.endVisit(principal)
      },
      // The code grants are all a site's own integration holds in the broker: it is never installed, so nothing grants it a capability kind in the ledger, and it has no files folder of its own to delete.
      forgetGrants: (principal) => { broker.use.forgetPrincipal(principal) },
      dropAccountUse: (principal) => { walletServices()?.accountSpecific.dropPrincipal(principal) },
      accountUseOf: () => (walletServices()?.accountSpecific.all() ?? []).map((grant) => grant.principal as Principal),
      provides: (declaration) => hostProvides(declaration, functionsAnsweredBy(standards.view), declaration.type === 'crypto' ? providesOf(declaration) : hostCodesOf(declaration)),
      providerFor: (choice) => {
        const principal = integrationPrincipal(choice.origin, choice.declarationId) ?? ''
        return createIntegrationProvider({
          principal,
          // It runs for its site alone and has no instance on a tunnel: a call that serves a tunnel its host does not leave by is left to the providers that have one, and so is one that reaches a program on this
          // computer while the nodes do not serve the tunnel. Until the host runs its declaration is not known, and it is taken to reach one.
          ...ownRouteOnly(ctx, principal, () => ctx.onTheFly?.declaredOf(principal)?.reachesNode ?? true, saidOnce),
          name: choice.name,
          where: `a hidden page of ${new URL(choice.origin).host}`,
          codes: [...new Set(choice.codes.flatMap((code) => moduleCodeOf(code) ?? []))],
          groups: groupsProvided(choice.codes, standards.view),
          ...(choice.keys === undefined ? {} : { keys: choice.keys }),
          channelFor: channelOf,
          partiesOf: (context) => standards.router.partiesOf(context),
          registry: standards.view,
          strike
        })
      },
      levelOf: async (origin) => {
        const score = await ctx.websiteScore?.(origin, new URL(origin).hostname)
        return score === undefined || score.provider === null ? undefined : score.level
      },
      log: warn
    }), protocolScopes, (principal) => holdsPrincipal(integrations, principal))

    ctx.integrationHost?.onTheFlyFrom(onTheFly.hostSpecOf)
    // An integration the person installs from the site ends the site's own copy: the installed one answers for the whole browser.
    integrations.onChange(() => { onTheFly.reconcile().catch((error: unknown) => { failed('[integrations] a site\'s own integration could not be ended after an install:', error) }) })
    // A declaration Orivon's list turns off, or that a check refuses for another reason, stops running with its site still open.
    integrations.onChange(() => { onTheFly.recheck().catch((error: unknown) => { failed('[integrations] a site\'s own integration the checks refuse could not be ended:', error) }) })
    publishOnTheFly(ctx, onTheFly)
    // The pages a site's own protocol serves: a scheme is the site's for as long as it is open, and the person is asked once.
    installProtocolScopes(ctx, () => ctx.onTheFly, pageTracker, failed)
  },
  // The pool shuts the hosts down; the files they ran from go with the process.
  beforeQuit: async () => { await leave?.() }
}
