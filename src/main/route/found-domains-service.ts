// The domains a proxy or a tunnel integration is found to resolve, as the browser holds them: the record (`../../protocols/found-domains.ts`) over its file,
// the facts that keep a domain from being found read from the registry and the built-in protocols as they stand when one is, and the two ways a carrier ends.
// The proxy's address cleared or changed forgets the domains found for the old address; a tunnel integration no longer installed forgets its own. Each record,
// forget and state change leaves one line in the log that orivon://report carries, naming the domain and the kind of carrier, never a host. Disposable: tied to
// nothing but Node.

import { integrationOf } from './integration-identity.js'
import { forgetCarrier, forgetFound, foundFor, namespaceOf, recordFound, sameCarrier, setFoundState } from '../../protocols/found-domains.js'
import type { FoundCarrier, FoundDomain, FoundFacts, FoundState, RecordRefusal } from '../../protocols/found-domains.js'
import { BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import { isReservedNamespace } from '../../integrations/reserved.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { parseProxyAddress } from '../settings/proxy-checks.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { FoundDomainsStore } from './found-domains-store.js'

const PROXY_KEY = 'network.route.proxy'

/** What the service reads of the registry of integrations. */
export type FoundRegistry = Pick<IntegrationsService, 'entries' | 'onChange' | 'blockedFiles' | 'holdsUnreadable'>

/** The part of the settings store the proxy address is followed through. */
export interface ProxyAddressSettings {
  readonly get: (key: typeof PROXY_KEY) => string
  readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
}

export type FoundRecordResult = { readonly ok: true, readonly entry: FoundDomain } | { readonly ok: false, readonly reason: RecordRefusal }

export interface FoundDomainsService {
  list: () => readonly FoundDomain[]
  /** Records `domain` as found for `carrier`, unless it may not be found, a record holds it, or the record is full. */
  record: (domain: string, carrier: FoundCarrier) => FoundRecordResult
  /** Whether a record was removed. */
  forget: (domain: string) => boolean
  /** Whether a record changed. */
  setState: (domain: string, state: FoundState) => boolean
  /** The record of the top-level domain `host` is a name under, or undefined. */
  foundFor: (host: string) => FoundDomain | undefined
  /** Called after the record changed, by this service or because a carrier went. Returns the removal. */
  onChange: (listener: () => void) => () => void
  /** Reads the proxy's address from the settings store from now on: the domains found for any other address are forgotten, now and at every change. Call once the settings are read. */
  followProxy: (settings: ProxyAddressSettings) => void
  /** The carrier a tab on the person's own proxy is on: its address as the record writes it, or undefined while none is set. */
  proxyCarrier: () => FoundCarrier | undefined
  /** Stops following the registry and the settings. */
  stop: () => void
}

export interface FoundDomainsOptions {
  readonly store: FoundDomainsStore
  /** Without a registry (it did not start) no domain is claimed by a resolver and no tunnel integration is known to have gone. */
  readonly integrations?: FoundRegistry | undefined
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/** `host:port` of a proxy setting, the host in lower case and an IPv6 literal in brackets; undefined for an empty or malformed setting. */
export function proxyAddressOf (setting: string): string | undefined {
  const parsed = parseProxyAddress(setting)
  if (parsed === undefined) return undefined
  return `${parsed.host.includes(':') ? `[${parsed.host}]` : parsed.host.toLowerCase()}:${String(parsed.port)}`
}

const carrierWords = (kind: FoundCarrier['kind']): string => kind === 'socks5' ? 'the proxy' : 'a tunnel integration'

/** The facts that keep a domain from being found, read from the built-in protocols and, as they stand at each ask, the rows of the registry. */
export function foundFactsOf (integrations: Pick<IntegrationsService, 'entries'> | undefined): FoundFacts {
  const builtIn = new Set(BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.topLevelDomains.map((domain) => `.${domain}`)))
  return {
    reserved: isReservedNamespace,
    served: (domain) => builtIn.has(domain),
    claimed: (domain) => integrations?.entries().some((entry) => entry.type === 'name-resolution' && entry.key.toLowerCase() === domain) === true
  }
}

/** The principals of the tunnel integrations the registry holds. */
const tunnelPrincipals = (entries: readonly IntegrationEntry[]): Set<string> => new Set(entries.flatMap((entry) => entry.type === 'tunnel' && !entry.builtIn && entry.principal !== undefined ? [entry.principal] : []))

export function createFoundDomains (options: FoundDomainsOptions): FoundDomainsService {
  const { store, integrations } = options
  const now = options.now ?? Date.now
  const log = options.log ?? ((message: string) => { console.info(message) })
  const facts = foundFactsOf(integrations)
  const listeners = new Set<() => void>()
  let list: readonly FoundDomain[] = store.read()
  let proxy: FoundCarrier | undefined
  const stops: Array<() => void> = []

  const changed = (): void => {
    store.write(list)
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        log(`[route] a listener of the domains found for a proxy failed: ${String(error)}`)
      }
    }
  }

  const forgetWhere = (gone: (carrier: FoundCarrier) => boolean): void => {
    const lost = list.filter((entry) => gone(entry.carrier))
    if (lost.length === 0) return
    for (const entry of lost) list = forgetCarrier(list, entry.carrier)
    for (const kind of ['socks5', 'integration'] as const) {
      const ofKind = lost.filter((entry) => entry.carrier.kind === kind)
      if (ofKind.length > 0) log(`[route] ${ofKind.map((entry) => entry.domain).join(' ')} forgotten: ${carrierWords(kind)} is no longer there`)
    }
    changed()
  }

  /**
   * A domain an installed name resolver now claims goes: its group decides those names, so the record would keep them from every other route for nothing.
   * A record of a tunnel integration the registry no longer holds goes, unless the registry cannot say: a file it set aside, a record it kept that may be
   * the integration's, or a registry that cannot be read.
   */
  const pruneIntegrations = (): void => {
    if (integrations === undefined) return
    try {
      const claimed = list.filter((entry) => facts.claimed(entry.domain))
      if (claimed.length > 0) {
        for (const entry of claimed) list = forgetFound(list, entry.domain)
        log(`[route] ${claimed.map((entry) => entry.domain).join(' ')} forgotten: a name resolver now answers it`)
        changed()
      }
      if (integrations.blockedFiles().length > 0) return
      const installed = tunnelPrincipals(integrations.entries())
      forgetWhere((carrier) => {
        if (carrier.kind !== 'integration' || installed.has(carrier.principal)) return false
        const origin = integrationOf(carrier.principal)?.origin
        return origin === undefined || !integrations.holdsUnreadable(origin)
      })
    } catch (error) {
      log(`[route] the tunnel integrations could not be read, so no domain found for one is forgotten: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  pruneIntegrations()
  if (integrations !== undefined) stops.push(integrations.onChange(pruneIntegrations))

  return {
    list: () => list,
    record: (domain, carrier) => {
      const result = recordFound(list, { domain, carrier, foundAt: now() }, facts)
      if (!result.ok) return result
      list = result.list
      log(`[route] ${result.entry.domain} is found to be resolved by ${carrierWords(carrier.kind)}`)
      changed()
      return { ok: true, entry: result.entry }
    },
    forget: (domain) => {
      const gone = list.find((entry) => entry.domain === namespaceOf(domain))
      if (gone === undefined) return false
      list = forgetFound(list, gone.domain)
      log(`[route] ${gone.domain} is forgotten as a domain found for ${carrierWords(gone.carrier.kind)}`)
      changed()
      return true
    },
    setState: (domain, state) => {
      const next = setFoundState(list, domain, state)
      if (next === list) return false
      list = next
      log(`[route] ${namespaceOf(domain) ?? domain} is switched ${state}`)
      changed()
      return true
    },
    foundFor: (host) => foundFor(list, host),
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    followProxy: (settings) => {
      const read = (): void => {
        const address = proxyAddressOf(settings.get(PROXY_KEY))
        proxy = address === undefined ? undefined : { kind: 'socks5', address }
        forgetWhere((carrier) => carrier.kind === 'socks5' && (proxy === undefined || !sameCarrier(carrier, proxy)))
      }
      read()
      stops.push(settings.onChange((change) => { if (change.key === PROXY_KEY) read() }))
    },
    proxyCarrier: () => proxy,
    stop: () => { for (const stop of stops.splice(0)) stop() }
  }
}
