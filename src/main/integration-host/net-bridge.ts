// The sockets of one host of an integration that reaches the network: the browser's end of `orivonIntegration.net`. A request arrives
// on the host's own web contents and is answered for the integration that host runs for, which the pool fixed when it forked the
// host and no message can change. The sockets are the broker's own (handle table, route identity, allowance, the grants the principal
// holds), filed under that principal and checked exactly as a site's are: a listener or a datagram socket is the broker's to grant
// or refuse, by the ports and scope of the grant, never this file's. Each socket's bytes travel on a port of its own behind the
// credit windows of the relay, and never on the host's channel of calls (channel.ts). A listener's accepted connections and a
// datagram socket's packets travel on the port the host's main frame was handed for it, and on no other. No Electron: the web
// contents are given as functions, so the rules run under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { admitControlCall } from '../../broker/transport/control-limiter.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import { dispatchNet } from '../../broker/transport/dispatch/net.js'
import type { NetControlMethod } from '../../broker/transport/dispatch/net.js'
import { envelopeId, isRequestEnvelope, isRouterPortParams } from '../../broker/transport/ipc-validation.js'
import { createPendingDials } from '../../broker/transport/pending-dials.js'
import { createPendingUses } from '../../broker/transport/pending-uses.js'
import type { PortDeliveryOptions } from '../../broker/transport/relay/deliver-port.js'
import { createPortRegistry } from '../../broker/transport/relay/port-registry.js'
import type { PortRegistry } from '../../broker/transport/relay/port-registry.js'
import type { ControlEvent, PortDeliveryFrame, PortPair, PortTransport, RegisteredSocket } from '../../broker/transport/relay/port-transport.js'
import { toFailureResponse } from '../../broker/transport/response-envelope.js'
import { withTimeout } from '../../broker/transport/with-timeout.js'
import { fail } from '../../broker/errors.js'
import type { ResponseEnvelope } from '../../contracts/index.js'
import type { HostRouter } from '../network/router-ports.js'
import { INTEGRATION_HOST_NET_PORT_CHANNEL } from '../channels.js'

/** What a host may ask for: the control methods of a page's `orivon.net`, each answered by the broker under the host's principal. */
const METHODS: ReadonlySet<string> = new Set<NetControlMethod>(['net.connect', 'net.connectSecure', 'net.lookup', 'net.udpBind', 'net.listen', 'net.listenSecure', 'net.close', 'net.setNoDelay', 'net.setKeepAlive', 'net.cancel',
  'net.udpJoinGroup', 'net.udpLeaveGroup', 'net.udpMulticastInterface', 'net.udpMulticastLoopback'])
/** What a switched-off integration is refused: every call that opens a socket or a listener or asks the network a question. Ending or tuning what it already holds stays answerable. */
const OPENS: ReadonlySet<string> = new Set<NetControlMethod>(['net.connect', 'net.connectSecure', 'net.lookup', 'net.udpBind', 'net.listen', 'net.listenSecure'])
/** The two calls of `orivonIntegration.router`, which ride this channel as the host's own and are no method of a page's `orivon.net`. */
const ROUTER_METHODS: ReadonlySet<string> = new Set(['router.open', 'router.close'])

export interface HostNetDeps {
  /** The integration this host runs for, as the pool bound it to the host. */
  readonly principal: Principal
  /** The host's main frame now, or null once the document is gone. The only frame a request is taken from and a port is given to. */
  readonly mainFrame: () => PortDeliveryFrame | null
  /**
   * Whether the integration may run now, read at every request: the person has it off, or its rows are gone, and nothing it asks to open is served, whatever grants the broker holds for it and
   * whether its host has left yet. The check does not depend on the host ending.
   */
  readonly runs: () => boolean
  /** The broker's net methods, each taking the principal in place of an origin. */
  readonly net: Pick<Broker['net'], 'connect' | 'connectSecure' | 'lookup' | 'udpBind' | 'listen' | 'listenSecure'>
  /** The host's router ports (`../network/router-ports.ts`). A host given none answers every router call `denied`. */
  readonly router?: Pick<HostRouter, 'open' | 'close' | 'closeAll'>
  readonly createPortPair: () => PortPair
  readonly limiter?: ControlLimiter
  readonly log?: (message: string) => void
  /**
   * Called with the host a `net.connect` or `net.connectSecure` asked for when the broker refused it as `denied`, which is how an address no integration may reach is
   * refused (`unreachable`, the unresolved name's code, is for a name's answers, and is not reported: nothing here tells which names resolve to the person's own network).
   * The integration is told the code alone; this is for the browser's own record of why a tunnel fails.
   */
  readonly refused?: (host: string) => void
  /**
   * Called before a `net.connect` is answered, with the host and port it names, for an integration whose declaration says it may be asked about an address it does not
   * cover (`askConnect`): resolves once the person has answered, or at once when nothing is asked. The connect is then decided by the broker over what the integration holds
   * now, whatever this resolves to, so a yes only ever adds the one pattern the broker then checks as it checks every other. Never rejects; ends when `abandoned` aborts.
   */
  readonly askConnect?: (host: string, port: number, abandoned: AbortSignal) => Promise<unknown>
}

export interface HostNet {
  /** Answers one request that arrived on the host's web contents. Never rejects. */
  handle: (event: ControlEvent, envelope: unknown) => Promise<ResponseEnvelope<unknown>>
  /** The host is gone: every socket it opened ends. */
  close: () => Promise<void>
}

export function createHostNet (deps: HostNetDeps): HostNet {
  const { principal, mainFrame } = deps
  /** The ids of the sockets this host holds, so the end of the host can close what its ports have not; a socket the relay releases leaves it with the registry. */
  const open = new Map<string, () => Promise<void>>()
  const ended = new AbortController()
  const held = createPortRegistry<RegisteredSocket>()
  const registry: PortRegistry<RegisteredSocket> = {
    register: (owner, id, value) => {
      held.register(owner, id, value)
      open.set(id, value.close)
    },
    get: held.get,
    remove: (owner, id) => {
      held.remove(owner, id)
      open.delete(id)
    }
  }

  /**
   * `deliverPort`'s counterpart for a host. A port is a bearer capability, so it is handed to the frame that asked only if that frame
   * is still the host's main frame; `callerKeyFromSenderFrame` is not asked, because it names the site the host belongs to and would
   * make the check pass for any document of that origin (the integration is not that site).
   */
  const deliver = async ({ handleId, frame, port2, abandon }: PortDeliveryOptions): Promise<void> => {
    if (frame === null || frame !== mainFrame()) {
      await abandon('the host\'s frame changed before its port could be delivered')
      return
    }
    try {
      frame.postMessage(INTEGRATION_HOST_NET_PORT_CHANNEL, { handleId }, [port2])
    } catch {
      await abandon('the host went away before its port could be delivered')
    }
  }

  const transport: PortTransport = { createPortPair: deps.createPortPair, registry, dials: createPendingDials(), uses: createPendingUses(), bare: createPortRegistry(), deliver }

  async function run (event: ControlEvent, method: NetControlMethod, id: string, payload: unknown, timeoutMs: number): Promise<unknown> {
    const frame = event.senderFrame
    const pending = frame !== null && (method === 'net.connect' || method === 'net.connectSecure') ? transport.dials.begin(frame, principal, id) : undefined
    try {
      return await withTimeout(async (abandoned) => {
        const dial = AbortSignal.any([abandoned, ended.signal, ...(pending?.signal === undefined ? [] : [pending.signal])])
        return await dispatchNet({ net: deps.net as Broker['net'] }, principal, method, payload, event, transport, dial)
      }, timeoutMs)
    } finally {
      pending?.end()
    }
  }

  /** `router.open` and `router.close`: the router service answers under the grants the principal holds, and a host that is off asks it nothing. */
  async function handleRouter (id: string, method: string, payload: unknown): Promise<ResponseEnvelope<unknown>> {
    if (!isRouterPortParams(payload)) return { id, ok: false, code: 'invalid', message: `${method} requires { port: a whole number from 1024 to 65535 }` }
    try {
      if (deps.router === undefined || (method === 'router.open' && !deps.runs())) throw fail('denied', 'no router port was authorised')
      if (!(await admitControlCall(deps.limiter, principal, method))) return { id, ok: false, code: 'limit', message: 'this integration is calling too frequently; wait and retry' }
      if (method === 'router.open') return { id, ok: true, result: await deps.router.open(payload.port) }
      await deps.router.close(payload.port)
      return { id, ok: true, result: null }
    } catch (error) {
      return toFailureResponse(id, error)
    }
  }

  /**
   * The question an address the integration holds nothing for may put to the person, before the connect that named it; the time it took is out of the budget of the call, so a
   * page that waits for its connect waits no longer than it said it would. Anything but a `net.connect` naming a host and a port goes through with its budget as it came.
   */
  async function askedFirst (method: string, payload: unknown, timeoutMs: number): Promise<number> {
    if (method !== 'net.connect' || deps.askConnect === undefined) return timeoutMs
    const { host, port } = (payload ?? {}) as { host?: unknown, port?: unknown }
    if (typeof host !== 'string' || typeof port !== 'number') return timeoutMs
    const started = Date.now()
    const limited = Number.isFinite(timeoutMs) && timeoutMs > 0
    await deps.askConnect(host, port, limited ? AbortSignal.any([ended.signal, AbortSignal.timeout(timeoutMs)]) : ended.signal)
    return limited ? Math.max(1, timeoutMs - (Date.now() - started)) : timeoutMs
  }

  return {
    handle: async (event, envelope) => {
      if (!isRequestEnvelope(envelope)) return { id: envelopeId(envelope), ok: false, code: 'invalid', message: 'malformed request envelope' }
      // The frame is the host's own main frame, or the request is not this host's: a subframe or a navigated document is nobody.
      if (event.senderFrame === null || event.senderFrame !== mainFrame()) return { id: envelope.id, ok: false, code: 'denied', message: 'no authenticated host for this frame' }
      const { method } = envelope
      if (ROUTER_METHODS.has(method)) return await handleRouter(envelope.id, method, envelope.payload)
      if (!METHODS.has(method)) return { id: envelope.id, ok: false, code: 'invalid', message: `unknown control method: ${method}` }
      if (OPENS.has(method) && !deps.runs()) return { id: envelope.id, ok: false, code: 'denied', message: 'this integration is off' }
      if (!(await admitControlCall(deps.limiter, principal, method))) return { id: envelope.id, ok: false, code: 'limit', message: 'this integration is calling too frequently; wait and retry' }
      try {
        const budget = await askedFirst(method, envelope.payload, envelope.timeoutMs)
        return { id: envelope.id, ok: true, result: await run(event, method as NetControlMethod, envelope.id, envelope.payload, budget) }
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code
        if (code === undefined) deps.log?.(`[integration-host] a net request failed: ${String(error)}`)
        const asked = (envelope.payload as { host?: unknown } | null)?.host
        if (code === 'denied' && (method === 'net.connect' || method === 'net.connectSecure') && typeof asked === 'string') deps.refused?.(asked)
        return toFailureResponse(envelope.id, error)
      }
    },
    close: async () => {
      ended.abort()
      const closing = [...open.values()]
      open.clear()
      await Promise.allSettled([deps.router?.closeAll(), ...closing.map(async (close) => { await close() })])
    }
  }
}
