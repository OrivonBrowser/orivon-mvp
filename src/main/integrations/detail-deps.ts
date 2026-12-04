// The part of the integrations domain's dependencies that comes from the running browser: what an integration's own page
// reads, and the nodes it can restart. Absent while the standards have not started, and the page then has no detail to show.
import { AGENT_ROW_ID } from '../../builtin-agent/declaration.js'
import { BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import { clearBuiltinAgentData } from '../builtin-agent/delete-data.js'
import { GNOSIS_LIGHT_CLIENT_ID, HELIOS_ID, IPFS_NODE_ID, SWARM_NODE_ID } from './builtins/network-nodes.js'
import type { SubsystemContext } from '../registry.js'
import { standardOffShown } from '../standards/standard-switch.js'
import { ipfsNode } from '../verifier/ipfs-node-subsystem.js'
import { restartLightClient } from '../verifier/verifier-subsystem.js'
import { accountKeyPinsOf } from '../wallet/account-key-pins.js'
import { integrationHid } from '../sessions/integration-hid.js'
import { swarmNode } from '../verifier/swarm-node-subsystem.js'
import { detailFactsOf } from './detail-facts.js'
import type { IntegrationsDomainDeps } from './integrations-domain.js'
import { needsKeptFiles } from './kept-files.js'
import { defaultHealth } from './page-rows.js'
import { holdersFactsOf } from './standard-holders.js'
import { unpackedFolderName } from '../unpacked/unpacked-deps.js'

/** What the packages read of the running browser: the names the sites hold, the protocols it serves and the pictures, each read when the page asks, as the install is published once the pages start. */
export function packageFacts (ctx: SubsystemContext): NonNullable<IntegrationsDomainDeps['packages']> {
  return {
    names: { of: (origin) => ctx.integrationInstall?.packageNames.of(origin), list: () => ctx.integrationInstall?.packageNames.list() ?? [] },
    protocols: BUILTIN_PROTOCOLS,
    picturesFor: async (pictures, entries) => await ctx.integrationInstall?.icons.picturesFor(pictures, entries) ?? new Map(),
    candidatesFor: async (name) => await ctx.catalogue?.candidates({ package: name }) ?? [],
    carriedFor: async (origin) => await ctx.integrationInstall?.carriedOffers?.(origin) ?? [],
    shippedFor: async (name) => await ctx.extensions?.carriedBy(name) ?? []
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

/** What the background pool counts for the host of an integration, read when the list is asked for. */
const backgroundCostOf = (ctx: SubsystemContext): NonNullable<IntegrationsDomainDeps['hostCostOf']> => (principal) => ctx.integrationHost?.reading().pools.background.hosts.find((host) => host.principal === principal)?.costMb

export function detailDeps (ctx: SubsystemContext): Pick<IntegrationsDomainDeps, 'detail' | 'packages' | 'standardHolders' | 'hostCostOf'> {
  const standards = ctx.standards
  if (standards === undefined) return { packages: packageFacts(ctx), hostCostOf: backgroundCostOf(ctx) }
  return {
    packages: packageFacts(ctx),
    hostCostOf: backgroundCostOf(ctx),
    standardHolders: holdersFacts(ctx, standards),
    detail: detailFactsOf({
      standards,
      standardOff: standardOffShown(standards.view, () => ctx.integrations),
      healthOf: ctx.integrationHealth?.healthOf ?? defaultHealth,
      broker: ctx.broker,
      brokerNow: () => ctx.broker,
      approvedDevices: (principal) => integrationHid()?.approvedNames(principal) ?? [],
      keyChanged: (principal) => accountKeyPinsOf(ctx).changed(principal),
      updateHeldBack: (origin) => ctx.integrationInstall?.updates?.heldBack(origin),
      keptFiles: (origin, declaration) => ctx.integrations !== undefined && needsKeptFiles(ctx.integrations.keptHoldOf(origin), declaration),
      folderName: unpackedFolderName(ctx),
      skipped: (principal) => ctx.integrationHost?.lifetime.skipped(principal) === true,
      // Health is published after the pages start, so it is read at each ask.
      serves: (entry) => ctx.integrationHealth?.serves(entry) ?? true,
      // Published after the pages start, so it is read at each ask.
      softeningFor: async (origin, badge) => ctx.scoreSofteningFor === undefined ? { level: undefined, badge: undefined } : await ctx.scoreSofteningFor(origin, badge),
      restarts: new Map([
        [IPFS_NODE_ID, async () => { await ipfsNode.restart() }],
        [SWARM_NODE_ID, async () => { await swarmNode.restart() }],
        [HELIOS_ID, async () => { await restartLightClient() }],
        [GNOSIS_LIGHT_CLIENT_ID, async () => { await restartLightClient() }]
      ]),
      clears: new Map([[AGENT_ROW_ID, async () => { await clearBuiltinAgentData(ctx) }]])
    })
  }
}
