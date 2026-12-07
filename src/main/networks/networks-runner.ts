// Wires the Available networks source to the live nodes: the verifier host's light client, the IPFS and Swarm nodes,
// the Nym tunnel and Electron's process metrics, and tells diagnostics where to read the nodes' state for a report. The
// decisions are networks-source.ts's and networks-view.ts's.

import { app } from 'electron'
import { DEFAULT_LOAD_ORDER } from '../../protocols/resolution/load-order.js'
import { asEarlierRows, loadOrderOf, useModeOfEarlier, useNodeCardSource } from '../integrations/builtins/loading.js'
import { setNetworkReader } from '../diagnostics/network-hook.js'
import { nodeCardSourcesOf } from '../verifier/host-config.js'
import { ipfsNode } from '../verifier/ipfs-node.js'
import { nodesRunThroughTunnel } from '../verifier/node-route.js'
import { swarmNode, swarmPlainKeyLeft } from '../verifier/swarm-node-subsystem.js'
import { lightClientForcedOff, nodeTraffic, onVerifierChange, verifierView } from '../verifier/verifier-subsystem.js'
import type { SettingsStore } from '../settings/settings-store.js'
import type { SubsystemContext } from '../registry.js'
import { typeWords } from '../integrations/install-refusals.js'
import { carriedOriginsOf } from '../integrations/listed-origins.js'
import { GRANTS_FILE } from '../integrations/stored-file.js'
import { nymSourceFor, tunnelSourceFor } from './nym-watch.js'
import { createNetworksSource } from './networks-source.js'
import type { NetworksSource, ProcessMetric } from './networks-source.js'

/** Electron reports 0 CPU for a process until a second reading; a gap this long means the next one is a first. */
const CPU_WARM_MS = 10_000
let lastSample = 0

function readMetrics (): readonly ProcessMetric[] {
  const warm = Date.now() - lastSample < CPU_WARM_MS
  lastSample = Date.now()
  return app.getAppMetrics().map((metric) => ({
    pid: metric.pid,
    serviceName: metric.serviceName,
    memoryKb: metric.memory.workingSetSize,
    cpuPercent: warm ? metric.cpu.percentCPUUsage : undefined
  }))
}

export function createNetworks (settings: SettingsStore, ctx: SubsystemContext): NetworksSource {
  const carried = carriedOriginsOf(ctx)
  const source = createNetworksSource({
    loadOrder: {
      nodeSources: () => ctx.integrations === undefined ? { node: false, gateways: false } : nodeCardSourcesOf(ctx.integrations),
      rows: () => ctx.integrations === undefined ? DEFAULT_LOAD_ORDER : asEarlierRows(loadOrderOf(ctx.integrations.entries()), ctx.integrationInstall?.rowCarries ?? []),
      useNodeCardSource: (card, source) => ctx.integrations?.change(useNodeCardSource(card, source, ctx.integrationInstall?.rowCarries ?? [])).ok ?? false,
      useRowMode: (from, mode) => ctx.integrations?.change(useModeOfEarlier(from, mode, ctx.integrationInstall?.rowCarries ?? [])).ok ?? false,
      // The switch moves rows of the built-in choices and of the installed list; the record of what was allowed is not written by it.
      unusable: () => (ctx.integrations?.blockedFiles() ?? []).some((file) => file !== GRANTS_FILE),
      onChange: (listener) => ctx.integrations?.onChange(listener) ?? (() => {})
    },
    settings: { get: (key) => settings.get(key), set: (key, value) => settings.set(key, value), isHeld: (key) => settings.heldKeys().includes(key), onChange: (listener) => settings.onChange(listener) },
    lightClient: { view: verifierView, forcedOff: lightClientForcedOff, onChange: onVerifierChange },
    ipfs: ipfsNode,
    swarm: swarmNode,
    swarmPlainKeyLeft,
    traffic: nodeTraffic,
    nodesThroughTunnel: nodesRunThroughTunnel,
    nym: nymSourceFor(ctx),
    tunnel: tunnelSourceFor(ctx),
    integrations: {
      // The nodes and the tunnel have cards of their own above; the built-in Account has none, so it is listed here when it needs the person.
      list: () => (ctx.integrations?.entries() ?? []).flatMap((entry) => (entry.builtIn && entry.type !== 'account') || ctx.integrationHealth === undefined
        ? []
        : [{ id: entry.id, name: entry.name, typeWords: typeWords(entry.type), health: ctx.integrationHealth.healthOf(entry), ...(entry.builtIn && entry.icon !== undefined ? { icon: entry.icon } : {}), ...(carried(entry.origin) ? { shipped: true as const } : {}) }]),
      onChange: (listener) => ctx.integrationHealth?.onChange(listener) ?? (() => {})
    },
    metrics: readMetrics
  })
  setNetworkReader(source.states)
  return source
}
