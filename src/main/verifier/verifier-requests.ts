// The requests the loader and the shell make of the verifier host: wait for it to listen, then ask. Split out of
// ./verifier-subsystem.ts, which owns the host's state and hands this factory the reads it needs.

import type { ContentAddress } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { HostReplies, HostRequest, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import { mountCeilingMs } from '../../protocols/verifier-host/pace.js'
import { contentAddressOf } from './content-address.js'
import type { HostSupervisor } from './host-supervisor.js'
import type { ListeningGate } from './listening-gate.js'

/** A mount may wait for the light client to sync, resolve a name and follow its pointers: the host's own bound (verifier-host/pace.ts) and this much beyond it, so the host's answer is the one that comes. */
const MOUNT_GRACE_MS = 5_000

export interface VerifierRequestInputs {
  readonly startHost: () => void
  readonly listeningGate: ListeningGate
  readonly supervisor: () => HostSupervisor | undefined
  readonly routeOf: (origin: string) => { readonly route?: TunnelRoute }
  readonly throughTunnel: () => boolean
}

export interface VerifierRequests {
  requestHost: <K extends HostRequest['kind']>(request: Extract<HostRequest, { kind: K }>, timeoutMs: number) => Promise<HostReplies[K]>
  verifierContentAddress: (origin: string, partition?: string) => Promise<ContentAddress | undefined>
  verifierEthContentCid: (host: string, partition: string) => Promise<string | undefined>
}

export function createVerifierRequests (inputs: VerifierRequestInputs): VerifierRequests {
  /** Asks the host, starting it if it is not running and waiting until it listens; throws when it never started. */
  async function requestHost<K extends HostRequest['kind']> (request: Extract<HostRequest, { kind: K }>, timeoutMs: number): Promise<HostReplies[K]> {
    inputs.startHost()
    await inputs.listeningGate.whenSettled()
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) throw new Error('the verifier has not started')
    return await supervisor.request(request, timeoutMs)
  }

  /**
   * Where an origin's bundle is served from, for the loader: undefined for
   * any origin no protocol serves, and a throw when its name cannot be
   * verified now.
   *
   * Mounted in `partition` when given, the origin's own otherwise (the one a tab
   * opening it uses). A caller that is not that origin passes a partition of its
   * own, so what it asks never warms a name for anyone else (A256).
   */
  async function verifierContentAddress (origin: string, partition?: string): Promise<ContentAddress | undefined> {
    if (!servedByVerifier(origin)) return undefined
    const { route } = inputs.routeOf(origin)
    return contentAddressOf(await requestHost({ kind: 'mount', host: new URL(origin).hostname, partition: partition ?? new URL(origin).origin, ...inputs.routeOf(origin) }, mountCeilingMs(inputs.throughTunnel() || route !== undefined) + MOUNT_GRACE_MS))
  }

  /** The content CID a `.eth` host names, proven now in `partition`; undefined when it does not resolve. Never throws. */
  async function verifierEthContentCid (host: string, partition: string): Promise<string | undefined> {
    try {
      return (await verifierContentAddress(`https://${host}`, partition))?.cid
    } catch {
      return undefined
    }
  }

  return { requestHost, verifierContentAddress, verifierEthContentCid }
}
