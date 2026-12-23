// When the bridge carries what the mirror does not copy: the settings Orivon cannot write as a script of its own (a search for a script that
// finds one, the environment's proxy variables, an exception list it cannot read, settings it cannot read or fetch) and a copy that Chromium's own
// answers rejected. The sessions are then pointed at the bridge, which asks the computer's setting about each host it carries. Pure.

import type { SystemProxyConfig } from '../system-follow.js'
import type { MirrorProbe, MirrorReason } from './mirror-status.js'
import { environmentSetsProxy } from './read-environment.js'
import type { SettingsSourceName } from './settings-source.js'

/** The bypass list of the bridge's config: only the one that sends the loopback to the bridge too, so that the bridge decides for every host and the computer's own list is never read by a session. */
export const BRIDGE_BYPASS = '<-loopback>'

/** A host a bypass list can name as it is: letters, digits, dots and hyphens, so that no separator, wildcard or port of the list's own syntax can ride in on a name. */
const PLAIN_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/

/**
 * The config that points a session at the bridge on `port`. A developer run's names are bypassed as well: the launch rules map each to a loopback port, which
 * Chromium applies only to a request it resolves itself, never to one it sends to a proxy by name, so they must not reach the bridge, whose chain does not know them.
 */
export function bridgeConfigFor (port: number, developerHosts: readonly string[] = []): SystemProxyConfig {
  const bypassed = developerHosts.filter((host) => PLAIN_HOST.test(host))
  return { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${String(port)}`, proxyBypassRules: [BRIDGE_BYPASS, ...bypassed].join(';') }
}

/** The bridge's configs of one mirror. */
export interface BridgeConfigs {
  /** The config for `port` and `hosts`, the same object while neither moves. */
  readonly at: (port: number, hosts: readonly string[]) => SystemProxyConfig
  /** Whether `config` is one of these: a session set to that very object is on the bridge, whatever port the bridge has since. */
  readonly made: (config: SystemProxyConfig) => boolean
}

export function createBridgeConfigs (): BridgeConfigs {
  let last: { readonly key: string, readonly config: SystemProxyConfig } | undefined
  const all = new WeakSet<SystemProxyConfig>()
  return {
    at: (port, hosts) => {
      const key = JSON.stringify([port, hosts])
      if (last?.key !== key) {
        last = { key, config: bridgeConfigFor(port, hosts) }
        all.add(last.config)
      }
      return last.config
    },
    made: (config) => all.has(config)
  }
}

/** Why a setting is left to the system that the bridge carries instead. `no-proxy` and `detect` need what the settings say as well (`bridgeCarries`). */
const NOT_COPIED: ReadonlySet<MirrorReason> = new Set<MirrorReason>(['unsupported', 'unreadable', 'disagrees', 'unfetched'])

export interface BridgeFacts {
  /** Why the pass would leave the setting to the system. */
  readonly reason: MirrorReason
  readonly source: SettingsSourceName
  readonly environment: Readonly<Record<string, string | undefined>>
  /** What Chromium's question about the ordinary addresses came to, where the setting is a search for a script. */
  readonly probe: MirrorProbe
}

/**
 * Whether the bridge carries a setting the pass would leave to the system. A search for a script is carried once Chromium's own answer shows it
 * found one (where it found none, the composed script already answers DIRECT, and a probe that is not known yet is waited for). No proxy where
 * GNOME or KDE give none while the environment names one is the environment's proxy, which Chromium reads and Orivon does not write as a script.
 * Every setting that could not be read, carried or fetched, and every copy whose answers differed from Chromium's, is carried.
 */
export function bridgeCarries (facts: BridgeFacts): boolean {
  if (facts.reason === 'detect') return facts.probe === 'not-direct'
  if (facts.reason === 'no-proxy') return (facts.source === 'gnome' || facts.source === 'kde') && environmentSetsProxy(facts.environment)
  return NOT_COPIED.has(facts.reason)
}
