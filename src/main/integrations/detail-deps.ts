// The part of the integrations domain's dependencies that comes from the running browser: what an integration's own page
// reads, and the nodes it can restart. Absent while the standards have not started, and the page then has no detail to show.
import type { SubsystemContext } from '../registry.js'
import { standardOffShown } from '../standards/standard-switch.js'
import { accountKeyPinsOf } from '../wallet/account-key-pins.js'
import { integrationHid } from '../sessions/integration-hid.js'
import { detailFactsOf } from './detail-facts.js'
import type { IntegrationsDomainDeps } from './integrations-domain.js'
import { needsKeptFiles } from './kept-files.js'
import { isListedOrigin } from './listed-origins.js'
import { defaultHealth } from './page-rows.js'
import { rowActionsOf } from './row-actions.js'
import { holdersFactsOf } from './standard-holders.js'
import { unpackedFolderName } from '../unpacked/unpacked-deps.js'

/** What the packages read of the running browser: the names the sites hold, the pictures, each read when the page asks, as the install is published once the pages start. */
export function packageFacts (ctx: SubsystemContext): NonNullable<IntegrationsDomainDeps['packages']> {
  return {
    // `paired` is read at each ask as the rest is, and is false while the install is not published: a name under the browser's prefix is verified only where the build's list pairs it with its origin.
    names: { of: (origin) => ctx.integrationInstall?.packageNames.of(origin), list: () => ctx.integrationInstall?.packageNames.list() ?? [], paired: (name, origin) => ctx.integrationInstall?.packageNames.paired(name, origin) === true },
    picturesFor: async (pictures, entries) => await ctx.integrationInstall?.icons.picturesFor(pictures, entries) ?? new Map(),
    candidatesFor: async (name) => await ctx.catalogue?.candidates({ package: name }) ?? [],
    carriedFor: async (origin) => await ctx.integrationInstall?.carriedOffers?.(origin) ?? [],
    // Read at each ask, as the names are: false while the install is not published, so nothing is carried that the list does not say.
    carried: (origin) => isListedOrigin(ctx.integrationInstall?.packageNames, origin),
    listed: () => ctx.integrationInstall?.packageNames.listed() ?? []
  }
}

/** Who holds a code grant now: each site the broker knows and each integration with a grant record, read when the Standards list asks, since the broker is published after the pages start. */
function holdersFacts (ctx: SubsystemContext, standards: NonNullable<SubsystemContext['standards']>): NonNullable<IntegrationsDomainDeps['standardHolders']> {
  return holdersFactsOf({
    origins: () => ctx.broker?.app.registeredOriginsSync() ?? [],
    siteCodes: (origin) => ctx.broker?.use.hasGrantsSync(origin) === true ? ctx.broker.use.granted(origin).map((grant) => grant.code) : [],
    integrationUses: () => ctx.integrations?.grants.list().map((grant) => grant.uses) ?? [],
    moduleOf: (code) => standards.view.lookup(code)?.code
  })
}

export function detailDeps (ctx: SubsystemContext): Pick<IntegrationsDomainDeps, 'detail' | 'packages' | 'standardHolders'> {
  const standards = ctx.standards
  if (standards === undefined) return { packages: packageFacts(ctx) }
  return {
    packages: packageFacts(ctx),
    standardHolders: holdersFacts(ctx, standards),
    detail: detailFactsOf({
      standards,
      standardOff: standardOffShown(standards.view, () => ctx.integrations),
      healthOf: ctx.integrationHealth?.healthOf ?? defaultHealth,
      broker: ctx.broker,
      brokerNow: () => ctx.broker,
      approvedDevices: (principal) => integrationHid()?.approvedNames(principal) ?? [],
      keyChanged: (principal) => accountKeyPinsOf(ctx).changed(principal),
      keyChangedSince: (principal) => accountKeyPinsOf(ctx).changedSince(principal),
      updateHeldBack: (origin) => ctx.integrationInstall?.updates?.heldBack(origin),
      // Read at each ask, as the install is published once the pages start: a package the build carries records no test count.
      carried: (origin) => isListedOrigin(ctx.integrationInstall?.packageNames, origin),
      keptFiles: (origin, declaration) => ctx.integrations !== undefined && needsKeptFiles(ctx.integrations.keptHoldOf(origin), declaration),
      folderName: unpackedFolderName(ctx),
      skipped: (principal) => ctx.integrationHost?.lifetime.skipped(principal) === true,
      // Health is published after the pages start, so it is read at each ask.
      serves: (entry) => ctx.integrationHealth?.serves(entry) ?? true,
      // Published after the pages start, so it is read at each ask.
      softeningFor: async (origin, badge) => ctx.scoreSofteningFor === undefined ? { level: undefined, badge: undefined } : await ctx.scoreSofteningFor(origin, badge),
      // What a service that runs a row registered for it, read at each ask: a service may start after the pages.
      restarts: rowActionsOf(ctx).restarts(() => ctx.integrations?.entries() ?? []),
      clears: rowActionsOf(ctx).clears(() => ctx.integrations?.entries() ?? [])
    })
  }
}
