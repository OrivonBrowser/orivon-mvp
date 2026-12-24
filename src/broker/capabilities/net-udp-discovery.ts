// What `udp.discovery` adds to a UDP socket (./net-udp.ts): sharing a
// discovery port, joining multicast groups, and sending to groups and
// broadcast addresses whatever `udp.send` says. How fast an app may send this
// way is counted per app rather than per socket.

import type { BindScope, Datagram, GroupOptions, IpFamily, UdpMulticast } from '../../contracts/index.js'
import { LIMITS } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { GrantsChangeEmitter } from '../grants/grant-events.js'
import { errnoOf, fail } from '../errors.js'
import { canonicalAddress } from '../policy/address.js'
import { DISCOVERY_PORTS, broadcastAddresses, cardArgument, cardsFor, hopLimitStaysLocal, isMulticast, isSourceAddress, localGroup } from '../policy/discovery.js'
import { parsePrincipal } from '../policy/principal.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import type { CallWay } from '../route/provider.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import { createTokenBucketLimiter } from '../transport/token-bucket.js'
import type { BoundMulticast, BoundUdpSocket, CreateBrokerOptions, SendOutcome } from '../broker-contracts.js'

/** How long the broadcast addresses read from the network cards are used: a network that has just come up is met this late. */
const CARDS_KEPT_MS = 1_000

export interface UdpDiscoveryOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly onGrantsChanged: GrantsChangeEmitter['onChange']
  /** ./net.ts's own: how an integration on no tunnel leaves this computer. */
  readonly ways?: IntegrationWays | undefined
}

/** One socket's side of it. */
export interface SocketDiscovery {
  readonly multicast: Required<UdpMulticast>
  /** Sends `datagram` when it is for a group or a broadcast address and the grant is held; undefined, at once, leaves it to `udp.send`. */
  readonly send: (datagram: Datagram) => Promise<SendOutcome> | undefined
  /** The handle exists: from here on, a withdrawn grant closes a socket that holds a group or a shared port. */
  readonly attach: (handleId: string) => void
  readonly dispose: () => void
}

export interface UdpDiscovery {
  /** Refuses `reuseAddress` unless the grant is held, the socket reaches the network and `port` is a discovery port. */
  readonly checkReuse: (origin: string, scope: BindScope, port: number) => void
  readonly forSocket: (socket: { origin: string, way: CallWay | undefined, scope: BindScope, reuse: boolean, bound: BoundUdpSocket }) => SocketDiscovery
}

interface Membership {
  readonly family: 'IPv4' | 'IPv6'
  readonly group: string
  readonly source: string | undefined
  /** Card name to what the system was told it is. */
  readonly cards: Map<string, string>
}

export function createUdpDiscovery ({ deps, handleTable, ledger, onGrantsChanged, ways }: UdpDiscoveryOptions): UdpDiscovery {
  const held = (origin: string): boolean => ledger.currentGrant(origin, 'udp.discovery') !== undefined
  const interfaces = (): ReturnType<NonNullable<CreateBrokerOptions['interfaces']>> => deps.interfaces?.() ?? {}
  const now = deps.now ?? Date.now
  const sends = createTokenBucketLimiter({
    capacity: LIMITS.discoveryDatagramBurst,
    refillPerSecond: LIMITS.discoveryDatagramsPerSecond,
    now
  })

  // Asked for every datagram an app with the grant sends, wherever it goes, and reading the cards takes the system about
  // a tenth of a millisecond.
  let known: { readonly at: number, readonly addresses: ReadonlySet<string> } | undefined
  function isBroadcast (address: string): boolean {
    const at = now()
    if (known === undefined || Math.abs(at - known.at) >= CARDS_KEPT_MS) known = { at, addresses: broadcastAddresses(interfaces()) }
    return known.addresses.has(address)
  }

  function forSocket ({ origin, way, scope, reuse, bound }: Parameters<UdpDiscovery['forSocket']>[0]): SocketDiscovery {
    // As a network listener (./net-listen.ts, T20): a group is reached beside the person's proxy or tunnel. The tunnel is
    // the one of the page that bound the socket, and is asked about again after the wait, in which the person can turn it
    // on. A page beside a tunnelled one of its website is refused too, as it is told no `net.localAddresses`: a socket
    // hears its own multicast, and with it this computer's address.
    const routed = (): boolean => deps.routeFor?.(origin, way) !== undefined || deps.tunnelledByTab?.(origin) === true
    const behindProxy = async (): Promise<boolean> => ways?.carries(origin) === true ? await ways.behindProxy() : await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)
    const besideTheRoute = async (): Promise<boolean> => routed() || await behindProxy() || routed()
    /** What a change to this holder's grants is told as: an integration's as its site's (../grants/grant-events.ts). */
    const parsed = parsePrincipal(origin)
    const toldAs = parsed?.kind === 'integration' ? parsed.origin : origin
    const joined = new Map<string, Membership>()
    let handleId: string | undefined
    let disposed = false
    let unsubscribe: (() => void) | undefined

    function send (datagram: Datagram): Promise<SendOutcome> | undefined {
      if (!held(origin)) return undefined
      const multicast = isMulticast(datagram.address)
      return multicast || isBroadcast(datagram.address) ? sendToNetwork(datagram, multicast) : undefined
    }

    async function sendToNetwork (datagram: Datagram, multicast: boolean): Promise<SendOutcome> {
      const refused = (code: 'denied' | 'invalid' | 'limit' | 'unreachable'): SendOutcome => ({ sent: false, code })
      if (scope !== 'network' || bound.multicast === undefined) return refused('denied')
      try {
        if (await besideTheRoute() || !held(origin)) return refused('denied')
      } catch {
        return refused('unreachable')
      }
      if (multicast) {
        const group = localGroup(datagram.address)
        if (group === undefined) return refused('invalid')
        if (group === null || !hopLimitStaysLocal(group, datagram.ttl)) return refused('denied')
      }
      if (datagram.data.byteLength > LIMITS.maxDiscoveryDatagramBytes) return refused('invalid')
      if (!sends.tryConsume(origin)) return refused('limit')
      if (!multicast) {
        try {
          bound.multicast.allowBroadcast()
        } catch {
          return refused('unreachable')
        }
      }
      return await bound.send(datagram)
    }

    /** The socket's controls, once everything that may refuse a call that widens its reach has passed. */
    async function usable (): Promise<BoundMulticast> {
      const denied = (): Error => fail('denied', 'multicast needs the udp.discovery grant and a socket bound with scope \'network\'')
      if (!held(origin) || scope !== 'network') throw denied()
      if (await besideTheRoute() || !held(origin)) throw denied()
      if (disposed) throw fail('closed', 'the socket is closed')
      if (bound.multicast === undefined) throw fail('unreachable', 'this socket cannot take part in multicast')
      return bound.multicast
    }

    /** What `group` and `options` name, or 'invalid'; null for a group beyond the local network. */
    function membershipOf (group: unknown, options: GroupOptions | undefined): { key: string, family: 'IPv4' | 'IPv6', group: string, source: string | undefined } | null {
      const parsed = typeof group === 'string' ? localGroup(group) : undefined
      if (parsed === undefined) throw fail('invalid', 'the group must be a multicast address, written without a zone')
      if (parsed === null) return null
      const source = options?.source
      if (source !== undefined && !isSourceAddress(source, parsed.family)) throw fail('invalid', 'source must be a unicast address of the group\'s family')
      const written = canonicalAddress(group as string) ?? group as string
      return { key: `${written}|${source ?? ''}`, family: parsed.family, group: written, source }
    }

    function watch (): void {
      if (unsubscribe !== undefined || disposed) return
      unsubscribe = onGrantsChanged((changed) => {
        if (changed !== toldAs || held(origin) || handleId === undefined) return
        if (reuse || joined.size > 0) handleTable.fail(origin, handleId, 'revoked')
      })
    }

    const multicast: Required<UdpMulticast> = {
      joinGroup: async (group, options) => {
        const controls = await usable()
        const wanted = membershipOf(group, options)
        if (wanted === null) throw fail('denied', 'that group reaches beyond the local network')
        if (!controls.families.includes(wanted.family)) throw fail('invalid', `this socket is not bound for ${wanted.family}`)
        const cards = cardsFor(interfaces(), options?.address)
        if (cards.length === 0 && options?.address !== undefined) throw fail('invalid', 'address is not one of net.localAddresses()')
        const entry = joined.get(wanted.key) ?? { family: wanted.family, group: wanted.group, source: wanted.source, cards: new Map<string, string>() }
        if (!joined.has(wanted.key) && joined.size >= LIMITS.maxGroupsPerSocket) throw fail('limit', 'this socket holds as many groups as it may')

        let failure: unknown
        for (const card of cards) {
          if (entry.cards.has(card.name)) continue
          const argument = cardArgument(card, wanted.family)
          if (argument === undefined) continue
          try {
            controls.join(wanted.family, wanted.group, argument, wanted.source)
            entry.cards.set(card.name, argument)
          } catch (error) {
            failure = error
          }
        }
        if (entry.cards.size === 0) throw fail('unreachable', 'no network card could join the group', undefined, errnoOf(failure))
        joined.set(wanted.key, entry)
        watch()
      },

      leaveGroup: async (group, options) => {
        const wanted = membershipOf(group, options)
        const entry = wanted === null ? undefined : joined.get(wanted.key)
        if (wanted === null || entry === undefined || disposed) return
        const named = options?.address === undefined ? undefined : new Set(cardsFor(interfaces(), options.address).map((card) => card.name))
        for (const [name, argument] of entry.cards) {
          if (named !== undefined && !named.has(name)) continue
          try {
            bound.multicast?.leave(entry.family, entry.group, argument, entry.source)
          } catch {
            // A card that has gone took its membership with it.
          }
          entry.cards.delete(name)
        }
        if (entry.cards.size === 0) joined.delete(wanted.key)
      },

      setMulticastInterface: async (address) => {
        const controls = await usable()
        const card = typeof address === 'string' ? cardsFor(interfaces(), address)[0] : undefined
        if (card === undefined) throw fail('invalid', 'address must be one of net.localAddresses()')
        let applied = false
        let failure: unknown
        for (const family of controls.families) {
          const argument = cardArgument(card, family)
          if (argument === undefined) continue
          try {
            controls.setInterface(family, argument)
            applied = true
          } catch (error) {
            failure = error
          }
        }
        if (!applied) throw fail('unreachable', 'that network card cannot send for this socket', undefined, errnoOf(failure))
      },

      setMulticastLoopback: async (on) => {
        const controls = await usable()
        if (typeof on !== 'boolean') throw fail('invalid', 'on must be a boolean')
        try {
          controls.setLoopback(on)
        } catch (error) {
          throw fail('unreachable', 'the system refused the loopback setting', undefined, errnoOf(error))
        }
      }
    }

    return {
      multicast,
      send,
      attach: (id) => {
        handleId = id
        if (!reuse) return
        watch()
        if (!held(origin)) handleTable.fail(origin, id, 'revoked')
      },
      dispose: () => {
        disposed = true
        joined.clear()
        unsubscribe?.()
        unsubscribe = undefined
      }
    }
  }

  return {
    checkReuse (origin, scope, port) {
      if (scope !== 'network' || !DISCOVERY_PORTS.has(port) || !held(origin)) {
        throw fail('denied', 'reuseAddress needs the udp.discovery grant, scope \'network\' and a discovery port')
      }
    },
    forSocket
  }
}
