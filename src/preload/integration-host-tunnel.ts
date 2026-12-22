// The isolated-world half of `provideTunnel` in the host of a tunnel integration. The browser asks for a stream on the host's channel
// (`tunnel-open`) and hands the stream's port to this frame on a channel of its own; the main world runs the opener the page gave
// and pipes its stream to the socket built over that port (integration-host-net-world.ts), so the bytes of a connection cross the
// bridge as a socket's do and are never held here. A page's `TunnelStream` cannot cross `contextBridge` (only functions are proxied
// and a stream arrives as an inert copy), which is why the main world pumps it. Everything the page writes is hostile: a chunk that
// is not bytes is refused, the rest is copied out of whatever buffer it sat in and sent a frame at a time.
import { TUNNEL_STREAM, failureDetailOf, replyCodeOf } from '../integrations/host-protocol.js'
import type { OrivonErrorCode } from '../contracts/index.js'
import type { FromIntegration, ToIntegration } from '../integrations/host-protocol.js'
import type { PortLike } from './ports/socket.js'
import { toOrivonError } from './orivon-error.js'
import type { MainWorldSocketBridge } from './surface/main-world-bridges.js'
import { buildSocketBridge } from './surface/socket-bridge-result.js'

/** The target a stream is opened for, as the opener is told. */
export interface TunnelStreamTarget {
  readonly host: string
  readonly port: number
  readonly isolation: string
}

/**
 * What the main world registers for `provideTunnel`: opens the page's stream for one connection over `socket`, calls `opened` with
 * whether it opened, and starts the pipes. It resolves once the connection has ended: both pipes settled and the socket closed.
 * When the opener refused, `opened(false, code, words)` carries the error code it threw and its message, as it threw them: anything
 * that is not one of the codes, or not text, is dropped here, and the words are cleaned and cut before they leave this world.
 */
export type TunnelRun = (socket: MainWorldSocketBridge, target: TunnelStreamTarget, opened: (ok: boolean, code?: unknown, words?: unknown) => void) => Promise<void>

/** A `tunnel-open` for one connection to a named far end; a datagram channel is not one. */
export type TunnelStreamOpen = Extract<ToIntegration, { type: 'tunnel-open', host: string }>

/** The closure the main-world installer is handed: `provideTunnel` of the page ends here. */
export interface HostTunnelBridge {
  /** Whether the declaration's `kinds` holds `udp`, so that `provideTunnel` takes an opener of datagram channels. */
  readonly datagrams?: boolean
  readonly provide: (run: TunnelRun) => void
}

export interface HostTunnelDeps {
  /** Posts a message on the host's channel; throws when the message cannot be sent. */
  readonly post: (message: FromIntegration) => void
  /** The port the browser delivered for the stream with this id, whenever it arrives. */
  readonly waitForPort: (handleId: string) => Promise<PortLike>
  /** Whether the declaration's `kinds` holds `udp`; absent means it does not. */
  readonly datagrams?: boolean
}

export interface HostTunnel {
  readonly bridge: HostTunnelBridge
  /** A `tunnel-open` the browser sent. */
  readonly open: (message: TunnelStreamOpen) => void
}

/** Bytes of any realm: a chunk crosses the bridge as a copy made in the other world, so `instanceof` would name the wrong `Uint8Array`. */
const isBytes = (value: unknown): value is Uint8Array => ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]'

/** What a refusal tells the browser: the code only when the opener gave one of the spellings (a thrown `TypeError` has none), and its words cleaned and cut. */
function failureOf (code: unknown, words: unknown): { readonly failure?: OrivonErrorCode, readonly detail?: string } {
  const failure = typeof code === 'string' && replyCodeOf(code) === code ? code as OrivonErrorCode : undefined
  const detail = failureDetailOf(words)
  return { ...(failure === undefined ? {} : { failure }), ...(detail === undefined ? {} : { detail }) }
}

/** The socket of a stream with what the page writes made safe to send: bytes only, copied, a frame at a time. */
function guarded (socket: MainWorldSocketBridge): MainWorldSocketBridge {
  return {
    ...socket,
    write: async (chunk) => {
      if (!isBytes(chunk)) throw toOrivonError('invalid', { message: 'a tunnel stream carries bytes' })
      const own = new Uint8Array(chunk)
      for (let at = 0; at < own.byteLength; at += TUNNEL_STREAM.frameBytes) await socket.write(own.subarray(at, at + TUNNEL_STREAM.frameBytes))
    }
  }
}

export function createHostTunnel (deps: HostTunnelDeps): HostTunnel {
  let run: TunnelRun | undefined

  async function open (message: TunnelStreamOpen): Promise<void> {
    let answered = false
    const answer = (ok: boolean, code?: unknown, words?: unknown): void => {
      if (answered) return
      answered = true
      try { deps.post({ type: 'tunnel-opened', id: message.id, ok, ...(ok ? {} : failureOf(code, words)) }) } catch { /* the port is gone */ }
    }
    const opener = run
    if (opener === undefined) { answer(false); return }
    let port: PortLike
    try {
      port = await deps.waitForPort(String(message.id))
    } catch {
      answer(false)
      return
    }
    const socket = guarded(buildSocketBridge(
      { id: String(message.id), remoteAddress: message.host, remotePort: message.port, localAddress: '', localPort: 0 },
      port,
      // Closing a stream closes its port, which the browser reads as the end; there is no handle to release.
      async () => undefined
    ))
    try {
      await opener(socket, { host: message.host, port: message.port, isolation: message.isolation }, answer)
    } catch {
      // The opener failed in a way it did not report.
    }
    if (!answered) {
      answer(false)
      try { port.close() } catch { /* already closed */ }
    }
  }

  return {
    bridge: {
      ...(deps.datagrams === true ? { datagrams: true } : {}),
      provide: (registered) => {
        if (run !== undefined) throw toOrivonError('invalid', { message: 'the tunnel opener was registered already' })
        run = registered
        try {
          deps.post({ type: 'ready', provides: [], tunnel: true })
        } catch (error) {
          run = undefined
          throw error
        }
      }
    },
    open: (message) => { void open(message) }
  }
}
