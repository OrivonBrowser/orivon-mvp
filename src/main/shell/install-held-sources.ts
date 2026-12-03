// Hands the verifier what it needs to hold a site that holds a broad grant it was not asked about for a server's files, and to ask
// about it when the site is opened: the tabs showing the site, the dialog caller of a tab, the code grants and the account-specific
// grants asked about again beside its capabilities, and the integration of a claimed scheme, whose pages are held only while it is
// not judged Web3. Called by `index.ts` once the broker and the windows exist. Tied to Electron through what it is given.
import type { SubsystemContext } from '../registry.js'
import { codeFactsOf } from '../consent/code-grant-facts.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { heldCodeGrants } from '../verifier/held-code-grants.js'
import { createProtocolCap, protocolRowsOfContext } from '../verifier/protocol-trust.js'
import { configureUncheckedSource } from '../verifier/verifier-subsystem.js'
import { onAccountSpecificChanged } from '../wallet/account-specific-hook.js'
import { walletSite } from '../wallet/connect-hook.js'
import { heldAccountSpecific } from '../wallet/held-account-specific.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { ShellServices } from './shell-services.js'

export function installHeldSources (ctx: SubsystemContext, shell: Pick<ShellServices, 'windows' | 'scoreProvider'>): void {
  const broker = ctx.broker
  if (broker === undefined) return
  const standards = ctx.standards
  const factsOf = standards === undefined ? undefined : codeFactsOf(standards)
  configureUncheckedSource({
    broker, protocolCap: createProtocolCap(protocolRowsOfContext(ctx), shell.scoreProvider),
    tabsOn: (origin) => shell.windows.liveTabsOn(origin),
    callerFor: (tab) => dialogCallerFor(tab, (sender) => ctx.windowForSender?.(sender as never)),
    // The code grants a site holds at a broad risk are asked about again beside its capabilities.
    ...(standards === undefined ? {} : { heldKinds: [heldCodeGrants({ use: broker.use, view: standards.view, iconOf: (code) => factsOf?.(code)?.icon ?? 'code-network', onRevoked: (origin, code, group) => { walletSite.switched(origin, code, group, false) } }), heldAccountSpecific({ ofOrigin: (origin) => walletServices()?.accountSpecific.ofOrigin(origin) ?? [], revoke: (principal, origin) => walletServices()?.accountSpecific.revoke(principal, origin) ?? false, grant: (grant) => walletServices()?.accountSpecific.grant(grant) ?? false }, onAccountSpecificChanged)] })
  })
}
