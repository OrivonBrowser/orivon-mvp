// `DialSecure` over real TLS -- the ADR-0017 sibling of ./node-adapters.ts's
// dialTcp, in its own file for the same reason ./udp-adapter.ts is: little
// shared beyond wrapping a Node socket. `node:tls`'s `TLSSocket` IS a
// `net.Socket` (Node's own inheritance, not an assumption made here), so
// `destroySocket` -- the CloseReason table `dialOne` already uses -- applies
// unchanged (Rule 3).
//
// NO `electron` IMPORT, matching ./node-adapters.ts's own rule: everything
// below is testable against a real local TLS server and a real, freshly
// generated certificate, with no Electron and no mocking of the handshake
// itself -- a mocked TLS layer would prove nothing about certificate
// verification, which is the whole security property ADR-0017 rests on.

import { checkServerIdentity, connect as tlsConnect, createSecureContext } from 'node:tls'
import type { ConnectionOptions, DetailedPeerCertificate, PeerCertificate as NodePeerCertificate, SecureContext, SecureContextOptions, TLSSocket } from 'node:tls'
import { isIP } from 'node:net'
import type { Socket } from 'node:net'
import type { SecureHandshake } from '../../contracts/index.js'
import type { DialedSecureSocket, DialSecure, SecureDialOptions, SecureDialTarget } from '../broker-contracts.js'
import { DIAL_STAGGER_MS, DIAL_TIMEOUT_MS, destroySecureSocket, isPortRefusal, openTcp, portInUse } from './node-adapters.js'
import { raceAddresses } from './staggered-dial.js'
import { needsKeyDerivation, probeCredentials } from './credential-probe.js'
import { errnoOf, fail } from '../errors.js'
import { toPeerCertificate } from './tls-peer-certificate.js'
import { chainsToRoot, runtimeRoots } from './tls-anchor.js'
import { computerTrust } from './computer-roots.js'
import type { ComputerRoots } from './computer-roots.js'
import { socketReadable, socketWritable } from './socket-streams.js'

/**
 * The roots a dial trusts when the call supplies no `ca` of its own, in place of the runtime's and the computer's.
 * **Supplying either REPLACES the runtime's built-in root store; it does not
 * add to it** -- measured, not assumed: a real public host that handshakes
 * fine with no `ca` fails with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` the moment
 * an unrelated CA is passed.
 *
 * A TESTING SEAM ONLY. The production `dialTls` below passes none, so it
 * trusts the runtime's own store, and for a peer on the internet the roots this
 * computer's store adds (./computer-roots.ts), unless an app's call names its own `ca`
 * (`SecureDialOptions`, which ../capabilities/net-connect-secure.ts treats as removing
 * the certificate's binding of the granted name). Only a test constructing
 * its own dialer can set this, to exercise the default path against a
 * throwaway CA: there is no other way to hand a local test server a
 * certificate a trusted root actually signed.
 */
export interface DialTlsOptions {
  // Matches node:tls's own `SecureContextOptions.ca` shape exactly (a plain,
  // mutable array, not a readonly one) -- widening it here would only make
  // TypeScript reject the object literal handed to `tls.connect` below.
  readonly ca?: string | Buffer | Array<string | Buffer>
  /** What `target.runtimeRootsOnly` measures a chain against, in place of the runtime's own. */
  readonly roots?: readonly string[]
  /** The roots this computer's own store adds; the process's one reading of it when absent. */
  readonly computerRoots?: ComputerRoots
  /** The deadline for opening a bundle or an encrypted key on the worker (./credential-probe.ts). */
  readonly credentialMs?: number
}

/**
 * The `tls.connect` options for dialling `address` on `target`'s behalf.
 *
 * `servername` MUST be passed explicitly for a hostname, and omitting it does
 * not merely lose a nicety -- it breaks the handshake against most of the
 * public web. `tls.connect` does NOT default it from `host` in this object
 * form, so no SNI extension is sent, and a name-based virtual host answers
 * with whatever default certificate it keeps for clients that send none
 * (real Google answers a self-signed `CN = invalid2.invalid`). A local
 * single-certificate server cannot catch its absence; only a multi-tenant
 * host distinguishes the two. An IP literal gets none: SNI's grammar has no
 * place for one.
 *
 * `checkServerIdentity` is Node's own function, bound to the name the
 * certificate must carry, because Node's default would verify against
 * `servername || host` -- and `host` here may be a checked address literal
 * rather than the name, or `servername` an empty string meaning "no SNI".
 *
 * With `context`, the credentials and trust anchors are the ones it was built from and none of them is passed again:
 * `tls.connect` would open them afresh on every call, which for a bundle is the derivation each time.
 */
export function connectOptionsFor (address: string, target: SecureDialTarget, options: SecureDialOptions, base: DialTlsOptions, context?: SecureContext): ConnectionOptions {
  const identity = options.servername === undefined || options.servername === '' ? target.host : options.servername
  const sni = options.servername ?? (isIP(target.host) === 0 ? target.host : '')
  return {
    host: address,
    port: target.port,
    ...(sni === '' ? {} : { servername: sni }),
    ...(context === undefined ? credentialOptionsOf(options, base) : { secureContext: context }),
    ...(options.alpnProtocols === undefined ? {} : { ALPNProtocols: [...options.alpnProtocols] }),
    rejectUnauthorized: options.rejectUnauthorized !== false,
    checkServerIdentity: (_hostname: string, cert: NodePeerCertificate) => {
      const mismatch = checkServerIdentity(identity, cert)
      if (mismatch !== undefined || target.runtimeRootsOnly !== true) return mismatch
      // The runtime hands this the whole chain, typed as the leaf alone.
      return chainsToRoot(cert as DetailedPeerCertificate, base.roots ?? runtimeRoots()) ? undefined : fail('denied', 'the secure connection was not authorised')
    }
  }
}

/** The credential and trust-anchor options of `options`, as `tls.connect` and `tls.createSecureContext` both take them. */
function credentialOptionsOf (options: SecureDialOptions, base: DialTlsOptions): SecureContextOptions {
  const ca = options.ca === undefined ? base.ca : typeof options.ca === 'string' ? options.ca : [...options.ca]
  return {
    ...(ca === undefined ? {} : { ca }),
    ...(options.cert === undefined ? {} : { cert: options.cert }),
    ...(options.key === undefined ? {} : { key: options.key }),
    // A copy: a view would pin the whole buffer it was sliced from.
    ...(options.pfx === undefined ? {} : { pfx: Buffer.from(options.pfx) }),
    ...(options.passphrase === undefined ? {} : { passphrase: options.passphrase })
  }
}

/**
 * The context a dial's credentials make, opened once on this thread when they need a key derivation (the probe has just
 * shown they open in time), so that each address a dial tries does not derive again; undefined when they need none.
 */
function contextFor (options: SecureDialOptions, base: DialTlsOptions): SecureContext | undefined {
  if (!needsKeyDerivation(options)) return undefined
  try {
    return createSecureContext(credentialOptionsOf(options, base))
  } catch (error) {
    throw fail('invalid', 'the TLS credentials or trust anchors could not be loaded', undefined, errnoOf(error))
  }
}

/** Node types `authorizationError` as an Error; at runtime it is the verification error's code string (`_tls_wrap.js`'s onConnectSecure). */
export function authorizationErrorOf (socket: TLSSocket): string | undefined {
  if (socket.authorized) return undefined
  const raw: unknown = socket.authorizationError
  if (typeof raw === 'string') return raw
  return errnoOf(raw) ?? (raw instanceof Error ? raw.message : undefined)
}

function handshakeOf (socket: TLSSocket): SecureHandshake {
  const authorizationError = authorizationErrorOf(socket)
  const facts = {
    authorized: socket.authorized,
    alpnProtocol: socket.alpnProtocol ?? false,
    peerCertificate: toPeerCertificate(socket.getPeerCertificate())
  }
  return authorizationError === undefined ? facts : { ...facts, authorizationError }
}

/**
 * One dial-and-handshake attempt. With the default `rejectUnauthorized`,
 * Node fails the handshake with 'error' (the verification code as `.code`,
 * e.g. 'ERR_TLS_CERT_ALTNAME_INVALID') rather than ever reaching
 * 'secureConnect'; with `false` it connects and reports the code on
 * `authorizationError` instead.
 *
 * Mirrors ./node-adapters.ts's `dialOne` structure deliberately -- same abort
 * wiring, the same race above it -- because this is that function's sibling
 * for a secured connection, not a new pattern.
 */
export function dialOneSecure (connectOptions: ConnectionOptions, signal: AbortSignal, localPort?: number): Promise<DialedSecureSocket> {
  return new Promise((resolve, reject) => {
    // The TCP socket is kept beside the TLS one, which cannot send an RST of its own. A route brings its own.
    const raw = connectOptions.socket as Socket | undefined ?? openTcp(String(connectOptions.host), Number(connectOptions.port), localPort)
    let socket: TLSSocket | undefined
    const onAbort = (): void => {
      socket?.destroy()
      raw.destroy()
      reject(fail('revoked', 'the dial was abandoned'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    const settle = (): void => { signal.removeEventListener('abort', onAbort) }

    // Raw, not wrapped in an OrivonError -- matching dialOne's own division
    // of labour: ../io-errors.ts's mapTlsError is the caller's job, the one
    // place this failure becomes 'unreachable' plus a platformCode.
    // A failure of the connect is the raw socket's to report, and one of the handshake the TLS socket's.
    const failed = (error: NodeJS.ErrnoException): void => {
      settle()
      socket?.destroy()
      raw.destroy()
      reject(portInUse(error, localPort) ?? error)
    }
    raw.on('error', failed)

    const startTls = (): void => {
      try {
        socket = secure(tlsConnect({ ...connectOptions, socket: raw }))
      } catch (error) {
        settle()
        raw.destroy()
        // Thrown synchronously while building the secure context: a key,
        // certificate, pfx or passphrase the runtime cannot load. The app's
        // own input, so 'invalid'; the fixed message never echoes it.
        reject(fail('invalid', 'the TLS credentials or trust anchors could not be loaded', undefined, errnoOf(error)))
      }
    }
    const secure = (socket: TLSSocket): TLSSocket => socket.once('error', failed).once('secureConnect', () => {
      settle()
      // Our side stays open once the peer has ended its own, as a plain connection's does. Not before: a peer that ends in
      // the middle of a handshake has failed it.
      socket.allowHalfOpen = true
      // A `TLSSocket` IS a `net.Socket` (this file's own header), so the same
      // hand-written substitute for `Duplex.toWeb` that ../socket-streams.ts
      // built for `dialOne`/`wrapAccepted` applies unchanged here: a TLS
      // handle reads and writes through the same real `net.Socket` events,
      // and carries the same nodejs/node#63761 crash risk without it. See
      // ../socket-streams.ts's own header and README.md's Design notes.
      resolve({
        readable: socketReadable(socket),
        writable: socketWritable(socket, raw),
        remoteAddress: socket.remoteAddress ?? String(connectOptions.host),
        remotePort: socket.remotePort ?? connectOptions.port ?? 0,
        localAddress: socket.localAddress ?? '',
        localPort: socket.localPort ?? 0,
        ...handshakeOf(socket),
        setNoDelay: async (on) => { socket.setNoDelay(on) },
        setKeepAlive: async (on, initialDelayMs) => { socket.setKeepAlive(on, initialDelayMs) },
        destroy: async (reason) => { await destroySecureSocket(raw, socket, reason) }
      })
    })
    // Never around a socket still connecting: for a name with two addresses Node gives it another handle when the first
    // one fails, and the TLS layer, still on the handle that was closed, crashes the process (measured, Node 24).
    if (raw.connecting) raw.once('connect', startTls)
    else startTls()
  })
}

/** A failure before any handshake byte, which the next checked address may not share. */
function isConnectFailure (error: unknown): boolean {
  return (error as { syscall?: unknown } | null)?.syscall === 'connect'
}

/**
 * Rejects `'invalid'` unless `options`' credentials open: once per call, before any address or route is tried, so what takes
 * longer than the deadline to decrypt never reaches the main thread (./credential-probe.ts). A routed dial
 * (../route/routed-secure.ts) asks the same.
 */
export async function refuseUnopenableCredentials (options: SecureDialOptions, credentialMs?: number): Promise<void> {
  const probe = await probeCredentials(options, credentialMs === undefined ? {} : { deadlineMs: credentialMs })
  if (!probe.loads) throw fail('invalid', 'the TLS credentials or trust anchors could not be loaded', undefined, probe.code)
}

/**
 * Builds a `DialSecure`. `base` exists only for tests -- see `DialTlsOptions`'s
 * own doc for why production never supplies one.
 *
 * `target.addresses`, when present, are raced like dialTcp's, but a failure
 * past the connect (a handshake or verification failure) ends the race: the
 * server answered, and the next address would answer the same.
 */
export function createDialTls (base: DialTlsOptions = {}): DialSecure {
  return async (target, options, signal) => {
    await refuseUnopenableCredentials(options, base.credentialMs)
    const trust = base.ca === undefined ? await computerTrust(target, options, base.computerRoots) : {}
    const trusting: DialTlsOptions = trust.ca === undefined ? base : { ...base, ca: trust.ca }
    const context = contextFor(options, trusting) ?? trust.context
    return await raceAddresses(
      target.addresses ?? [target.host],
      (address, attemptSignal) => dialOneSecure(connectOptionsFor(address, target, options, trusting, context), attemptSignal, target.localPort),
      {
        signal,
        deadlineMs: DIAL_TIMEOUT_MS,
        staggerMs: DIAL_STAGGER_MS,
        timeoutError: () => fail('timeout', `connecting to ${target.host}:${String(target.port)} exceeded ${String(DIAL_TIMEOUT_MS)}ms`),
        isFatal: (error) => !isConnectFailure(error) && !isPortRefusal(error),
        preferred: isPortRefusal,
        retryAfterOthers: isPortRefusal,
        discard: async (dialed) => { await dialed.destroy('aborted') }
      }
    )
  }
}

/**
 * The production `DialSecure` -- exactly `createDialTls()` with no argument,
 * trusting the runtime's own default certificate store, and for a peer on the
 * internet this computer's too, unless a call names
 * its own `ca` (ADR-0017: no new dependency). Wired into
 * `CreateBrokerOptions.dialSecure` by ../transport/ipc-subsystem.ts's
 * `brokerIpcSubsystem`.
 */
export const dialTls: DialSecure = createDialTls()
