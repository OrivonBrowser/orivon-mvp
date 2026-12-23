// Wires the Available networks source to the live things: the registry's node rows with their health and their hosts' processes, and Electron's process metrics,
// and tells diagnostics where to read the cards' state for a report. The decisions are networks-source.ts's, node-rows.ts's and networks-view.ts's.

import { app } from 'electron'
import { setNetworkReader } from '../diagnostics/network-hook.js'
import { setTunnelReader } from '../diagnostics/tunnel-hook.js'
import { memoryInputOf, memoryOf } from '../diagnostics/process-memory.js'
import { withBuiltInRows } from '../integrations/installed-icons.js'
import { isLocalNode, localNodes, useNode } from '../integrations/node-readers.js'
import { onSystemProxyWord, systemProxyWordOf } from '../route/integration-system-proxy.js'
import { nodesRunThroughTunnel } from '../verifier/node-route.js'
import type { SettingsStore } from '../settings/settings-store.js'
import type { SubsystemContext } from '../registry.js'
import { typeWords } from '../integrations/install-refusals.js'
import { carriedOriginsOf } from '../integrations/listed-origins.js'
import { GRANTS_FILE } from '../integrations/stored-file.js'
import { nodeRowsOf } from './node-rows.js'
import { tunnelSourceFor } from './tunnel-watch.js'
import { setState } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { describeTunnels, reportedTunnel, tunnelFactsFor, tunnelReadingsOf, tunnelsInUse } from '../route/route-domain.js'
import { createNetworksSource } from './networks-source.js'
import type { NetworksSource, ProcessMetric } from './networks-source.js'

/** Electron reports 0 CPU for a process until a second reading; a gap this long means the next one is a first. */
const CPU_WARM_MS = 10_000
let lastSample = 0

/** Each process's own memory as last read: the view is drawn at once, so the reading behind a draw is for the next one, and the first draw of a process shows none. */
let ownMemory: ReadonlyMap<number, number> = new Map()

function readMetrics (): readonly ProcessMetric[] {
  const warm = Date.now() - lastSample < CPU_WARM_MS
  lastSample = Date.now()
  const metrics = app.getAppMetrics()
  memoryOf(metrics.map(memoryInputOf)).then((read) => { ownMemory = read }).catch((error: unknown) => { console.warn(`[networks] the memory of the processes was not read: ${String(error)}`) })
  return metrics.map((metric) => ({
    pid: metric.pid,
    serviceName: metric.serviceName,
    memoryKb: ownMemory.get(metric.pid),
    cpuPercent: warm ? metric.cpu.percentCPUUsage : undefined
  }))
}

/** The icons the install vetted for the node rows, read again at each change of the registry; a change of them is told to the popup. */
function createNodeIcons (ctx: SubsystemContext): { readonly of: (id: string) => string | undefined, readonly onChange: (listener: () => void) => () => void } {
  let icons: ReadonlyMap<string, string> = new Map()
  const listeners = new Set<() => void>()
  const signature = (urls: ReadonlyMap<string, string>): string => JSON.stringify([...urls])
  const read = (): void => {
    const entries = ctx.integrations?.entries() ?? []
    ctx.integrationInstall?.icons.urlsFor(withBuiltInRows(localNodes(entries), entries)).then((urls) => {
      if (signature(urls) === signature(icons)) return
      icons = urls
      for (const listener of listeners) listener()
    }).catch((error: unknown) => { console.warn(`[networks] the icons of the nodes were not read: ${String(error)}`) })
  }
  ctx.integrations?.onChange(read)
  read()
  return { of: (id) => icons.get(id), onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
}

export function createNetworks (settings: SettingsStore, ctx: SubsystemContext): NetworksSource {
  const carried = carriedOriginsOf(ctx)
  const icons = createNodeIcons(ctx)
  const source = createNetworksSource({
    nodes: {
      list: () => ctx.integrations === undefined || ctx.integrationHealth === undefined ? [] : nodeRowsOf({
        entries: () => ctx.integrations?.entries() ?? [],
        revocationOf: ctx.integrations.revocationOf,
        healthOf: (entry) => ctx.integrationHealth?.healthOf(entry) ?? { status: 'working' },
        summaryOf: (origin) => origin === undefined ? undefined : ctx.integrationInstall?.packageNames.of(origin)?.info?.summary,
        iconOf: icons.of,
        processOf: (principal) => ctx.integrationHost?.processInfoOf(principal),
        atProxyOf: systemProxyWordOf,
        carried
      }),
      use: (id, on) => ctx.integrations?.change(useNode(id, on, ctx.integrations.revocationOf)).ok ?? false,
      // The switch moves rows of the installed list; the record of what was allowed is not written by it.
      unusable: () => (ctx.integrations?.blockedFiles() ?? []).some((file) => file !== GRANTS_FILE),
      onChange: (listener) => {
        const stops = [ctx.integrations?.onChange(listener), ctx.integrationHealth?.onChange(listener), icons.onChange(listener), onSystemProxyWord(listener)]
        return () => { for (const stop of stops) stop?.() }
      }
    },
    settings: { get: (key) => settings.get(key), onChange: (listener) => settings.onChange(listener) },
    nodesThroughTunnel: nodesRunThroughTunnel,
    installedTunnels: {
      // The one the setting names counts as in use while it is off too: its card stays, to say its sites are stopped and to switch it on again.
      list: () => tunnelsInUse(describeTunnels({ ...tunnelFactsFor(ctx, settings), referenced: () => ctx.routes?.hub.kindsInUse() ?? [] }), [...ctx.routes?.hub.kindsInUse() ?? [], settings.get('network.route.kind')]),
      use: (tunnel, on) => tunnel.row !== undefined && (ctx.integrations?.change((entries) => setState(entries, { id: tunnel.row as string, key: BROWSER_SCOPE }, on ? 'on' : 'off')).ok ?? false)
    },
    tunnel: tunnelSourceFor(ctx),
    integrations: {
      // The nodes that run on this computer and the tunnel have cards of their own above; the built-in Account has none, so it is listed here when it needs the person. A node's card has no button to
      // accept a publisher, so one that waits for that stays here too.
      list: () => (ctx.integrations?.entries() ?? []).flatMap((entry) => {
        if ((entry.builtIn && entry.type !== 'account') || ctx.integrationHealth === undefined) return []
        const health = ctx.integrationHealth.healthOf(entry)
        if (isLocalNode(entry) && health.status !== 'needs-ok') return []
        return [{ id: entry.id, name: entry.name, typeWords: typeWords(entry.type), health, ...(entry.builtIn && entry.icon !== undefined ? { icon: entry.icon } : {}), ...(carried(entry.origin) ? { shipped: true as const } : {}) }]
      }),
      onChange: (listener) => ctx.integrationHealth?.onChange(listener) ?? (() => {})
    },
    metrics: readMetrics
  })
  const tunnels = () => describeTunnels({ ...tunnelFactsFor(ctx, settings), referenced: () => ctx.routes?.hub.kindsInUse() ?? [] })
  setTunnelReader(() => tunnelReadingsOf(tunnels(), carried), (key) => reportedTunnel(tunnels().find((tunnel) => tunnel.key === key), carried))
  // A report names a card by what the build knows of it: a node a package of the build carries by its name, any other installed node only as installed.
  setNetworkReader(() => source.states().map((state) => {
    const row = ctx.integrations?.entries().find((entry) => entry.id === state.id)
    return { ...state, id: row !== undefined && carried(row.origin) ? row.name : 'installed' }
  }))
  return source
}
