// The paths of the top-level domains as the host holds them: the sets main's name router computed, and the domains found for a proxy (`HostConfig.namePaths`, then `name-paths` while
// the host runs). The service mirrors them into the host's name router, which every reader of the host asks.

import { isDnsLabel } from '../resolution/dns-name.js'
import { MAX_NAME_PATH_DOMAINS } from './name-resolver-protocol.js'
import type { NamePaths } from './name-resolver-protocol.js'

export interface LiveNamePaths {
  readonly current: () => NamePaths
  /** Replaces the paths with what main sent. A message that is not what main sends changes nothing. */
  readonly set: (paths: unknown) => void
}

const NO_PATHS: NamePaths = Object.freeze({ integration: Object.freeze([]), engine: Object.freeze([]), other: 'engine', found: Object.freeze([]) })

function domainsOf (list: unknown): readonly string[] | undefined {
  if (!Array.isArray(list) || list.length > MAX_NAME_PATH_DOMAINS) return undefined
  return list.every((item) => typeof item === 'string' && isDnsLabel(item)) ? Object.freeze([...list as string[]]) : undefined
}

/** `paths` as a frozen copy, or undefined when it is not the shape main sends: a list of domains for each path and for the found ones, each a DNS label, at most the most there may be. */
function wellFormed (paths: unknown): NamePaths | undefined {
  if (typeof paths !== 'object' || paths === null) return undefined
  const { integration, engine, other, found } = paths as Partial<Record<keyof NamePaths, unknown>>
  const integrationDomains = domainsOf(integration)
  const engineDomains = domainsOf(engine)
  const foundDomains = domainsOf(found)
  if (integrationDomains === undefined || engineDomains === undefined || foundDomains === undefined || (other !== 'integration' && other !== 'engine')) return undefined
  return Object.freeze({ integration: integrationDomains, engine: engineDomains, other, found: foundDomains })
}

export function createLiveNamePaths (initial: unknown, log: (message: string) => void = () => {}): LiveNamePaths {
  let held = (initial === undefined ? undefined : wellFormed(initial)) ?? NO_PATHS
  if (initial !== undefined && held === NO_PATHS) log('[verifier] the paths of the top-level domains in the config were not what main sends; every name takes the engine path until it is told')
  return {
    current: () => held,
    set (paths) {
      const next = wellFormed(paths)
      if (next === undefined) log('[verifier] main sent paths of the top-level domains that are not what it sends; the ones held stay')
      else held = next
    }
  }
}
