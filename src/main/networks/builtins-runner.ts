// Wires the built-in integrations to the live things they report on and follow: the settings, and the same nodes, light client
// and Nym tunnel the Available networks popup reads. The decisions are
// `../integrations/builtin-health.ts`'s and `../integrations/seed-builtins.ts`'s.

import { useEngineSource } from '../browsing/search-engines.js'
import { nodeConditions } from '../network-nodes/node-conditions.js'
import { paymentsFeed } from '../wallet/payments-feed.js'
import { createBuiltinHealth } from '../integrations/builtin-health.js'
import type { HealthSettingKey } from '../integrations/builtin-health.js'
import { engineSourceOver, enginesSignature, servedOver } from '../integrations/builtins/search.js'
import type { EngineIcons } from '../integrations/builtins/search.js'
import { mirrorBuiltins } from '../integrations/seed-builtins.js'
import { publishIntegrationHealth } from '../registry.js'
import { claudeCodeSlot } from '../registry-claude-code.js'
import { modelsSlot } from '../registry-models.js'
import type { SubsystemContext } from '../registry.js'
import type { SettingsStore } from '../settings/settings-store.js'
import { ipfsNode } from '../verifier/ipfs-node-subsystem.js'
import { swarmNode } from '../verifier/swarm-node-subsystem.js'
import { lightClientForcedOff, onVerifierChange, verifierView } from '../verifier/verifier-subsystem.js'
import { accountKeyPinsOf } from '../wallet/account-key-pins.js'
import { walletHealth } from '../wallet/wallet-health.js'
import { nymSourceFor } from './nym-watch.js'

const HEALTH_SETTINGS: ReadonlySet<string> = new Set<HealthSettingKey>(['web3.lightClient', 'web3.swarmNode', 'network.nym.enabled', 'network.route.kind', 'network.route.proxy'])

/**
 * Registers the rows that follow a setting and publishes the health every row reports. The search engines the address bar
 * offers are the registry's rows from here, and `searchEnginesChanged` is told when those change.
 */
export function startBuiltins (settings: SettingsStore, ctx: SubsystemContext, searchEnginesChanged: () => void): void {
  const { integrations } = ctx
  if (integrations === undefined) return
  // The icon each engine's own files carry, vetted as every installed integration's is: read again at each change of the rows, and the list is announced once one arrives or changes.
  let icons: EngineIcons = new Map()
  useEngineSource(engineSourceOver(() => integrations.entries(), integrations.revocationOf, () => icons))
  const signature = (): string => enginesSignature(integrations.entries(), servedOver(integrations.entries(), integrations.revocationOf), icons)
  let engines = signature()
  const announceIfChanged = (): void => {
    const next = signature()
    if (next === engines) return
    engines = next
    searchEnginesChanged()
  }
  const readIcons = (): void => {
    const install = ctx.integrationInstall
    if (install === undefined) return
    install.icons.urlsFor(integrations.entries().filter((row) => row.type === 'search')).then((urls) => { icons = urls; announceIfChanged() }).catch((error: unknown) => { console.warn(`[integrations] the icons of the search engines were not read: ${String(error)}`) })
  }
  integrations.onChange(() => { announceIfChanged(); readIcons() })
  readIcons()
  mirrorBuiltins(integrations, { settings: { get: (key) => settings.get(key), set: (key, value) => { settings.set(key, value) }, onChange: (listener) => settings.onChange(listener) }, ...(ctx.preinstalledAdds === undefined ? {} : { preinstalled: ctx.preinstalledAdds }) })

  const nym = nymSourceFor(ctx)
  publishIntegrationHealth(ctx, createBuiltinHealth({
    settings: { get: (key) => settings.get(key) },
    lightClient: { view: verifierView, forcedOff: lightClientForcedOff },
    ipfs: ipfsNode,
    swarm: swarmNode,
    nym,
    wallet: walletHealth,
    entries: () => integrations.entries(),
    revocationOf: integrations.revocationOf,
    hasProvider: (code, caller) => ctx.standards?.router.hasProvider(code, caller) ?? false,
    hosted: (principal) => ctx.integrationHost?.lifetime.conditionOf(principal) ?? ctx.integrationHost?.tunnelHealth.conditionOf(principal),
    lacksOf: (principal) => ctx.integrationHost?.lifetime.lacksOf(principal) ?? [],
    keysHeldBack: (principal) => accountKeyPinsOf(ctx).heldBack(principal),
    stopOf: (principal) => integrations.grants.get(principal)?.stopped,
    nodeCondition: nodeConditions.failingOf,
    modelCondition: (rowId) => modelsSlot.get(ctx)?.conditionOf(rowId) ?? claudeCodeSlot.get(ctx)?.conditionOf(rowId),
    paymentCondition: paymentsFeed.stuckOf,
    onChange: (listener) => {
      const stops = [
        settings.onChange(({ key }) => { if (HEALTH_SETTINGS.has(key)) listener() }),
        onVerifierChange(listener),
        ipfsNode.onChange(listener),
        swarmNode.onChange(listener),
        nym.onChange(listener),
        walletHealth.onChange(listener),
        integrations.onChange(listener),
        nodeConditions.onChange(listener),
        modelsSlot.get(ctx)?.onChange(listener) ?? (() => {}),
        claudeCodeSlot.get(ctx)?.onChange(listener) ?? (() => {}),
        paymentsFeed.onChange(listener),
        ctx.integrationHost?.lifetime.onChange(listener) ?? (() => {}),
        ctx.integrationHost?.tunnelHealth.onChange(listener) ?? (() => {})
      ]
      return () => { for (const stop of stops) stop() }
    }
  }))
}
