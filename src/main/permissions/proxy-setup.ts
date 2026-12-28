// What the tunnel menu needs of the settings to set the person's proxy in place: its saved address, saving one the way Settings
// does (the same store, so the address is checked, kept and followed the same way) and the Test of a tunnel; and the three
// settings of the tunnel of the whole browser, moved the same way. Electron-free.
import { createSocks5Provider } from '../../broker/route/socks5.js'
import { probeSocks5 } from '../../broker/route/socks5-probe.js'
import type { SubsystemContext } from '../registry.js'
import { testInstalled as connectThrough, testProxy } from '../route/route-domain.js'
import type { TunnelKind } from '../route/route-state.js'
import { principalOfKey } from '../route/tunnel-keys.js'
import type { ProxyTestReply } from '../route/route-domain.js'
import { tunnelNameOf } from './site-info-tunnel.js'
import type { TunnelTestReply } from './tunnel-views.js'
import type { SettingsStore } from '../settings/settings-store.js'
import type { ProxySetup } from './site-info-controller.js'
import type { BrowserTunnels } from './site-info-browser.js'
import type { BrowserTunnelTab } from './site-info.js'

/** Whether an installed tunnel carries a connection, as the Test in Settings finds it: one is opened through its server, which is what starts its code. The detail says why its server could not be asked. */
async function testInstalled (ctx: Parameters<typeof tunnelNameOf>[0], principal: string, key: TunnelKind, connect: typeof createSocks5Provider): Promise<TunnelTestReply> {
  const tunnel = tunnelNameOf(ctx, key) ?? 'The tunnel'
  const servers = ctx.integrationHost?.tunnels
  if (servers === undefined) return { tunnel, ok: false, detail: 'It cannot be started here.' }
  const started = Date.now()
  let detail = ''
  const { ok } = await connectThrough(async () => await servers.endpoint(principal as Parameters<typeof servers.endpoint>[0]).catch((error: unknown) => {
    detail = error instanceof Error ? error.message : String(error)
    throw error
  }), connect)
  return ok ? { tunnel, ok, ms: Date.now() - started } : { tunnel, ok, detail }
}

export function proxySetup (ctx: Parameters<typeof tunnelNameOf>[0], settings: Pick<SettingsStore, 'get' | 'set'>, connect: typeof createSocks5Provider = createSocks5Provider): ProxySetup {
  return {
    address: () => settings.get('network.route.proxy'),
    save: (text) => {
      const result = settings.set('network.route.proxy', text)
      return result.ok ? 'ok' : result.reason === 'locked' ? 'refused' : 'invalid'
    },
    test: async (kind) => {
      const routes = ctx.routes
      if (routes === undefined) return { ok: false, reason: 'no-proxy' }
      const principal = principalOfKey(kind)
      if (principal !== undefined) return await testInstalled(ctx, principal, kind, connect)
      return await testProxy({ proxy: () => settings.get('network.route.proxy'), probe: probeSocks5 })
    }
  }
}

/** The settings the Browser-wide panel moves, each through the store Settings uses, so a window held to a tunnel or a file that could not be read refuses them there too. */
export function browserTunnels (settings: Pick<SettingsStore, 'get' | 'set'>, tabs: () => readonly BrowserTunnelTab[]): BrowserTunnels {
  return {
    tabs,
    nodes: () => settings.get('network.tunnel.nodes'),
    kind: () => settings.get('network.route.kind'),
    setKind: (kind) => settings.set('network.route.kind', kind).ok,
    setEverywhere: (on) => settings.set('network.tunnel.everywhere', on).ok,
    setNodes: (on) => settings.set('network.tunnel.nodes', on).ok
  }
}
