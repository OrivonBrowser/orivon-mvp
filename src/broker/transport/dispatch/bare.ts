// bare.run / paths / close / kill / awaitExit, split out of ../ipc.ts's dispatch() switch under code-guidelines.md
// Rule 2 (provisional, with the whole of `orivon.bare`). A worker's descriptor carries only its id and the tags of its
// four ports; the bytes travel over those ports, as a TCP socket's do (../relay/bare-worker.ts).

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { FailableBareWorker } from '../../bare-contracts.js'
import { LIMITS } from '../../../contracts/index.js'
import type { BareExit } from '../../../contracts/index.js'
import type { CallWay } from '../../route/provider.js'
import { BARE_EXIT_POLL_MS, isBareHandleParams, isBareKillParams, parseBareRunParams } from '../bare-params.js'
import type { BareControlMethod } from '../bare-params.js'
import { createBareWorkerRelay, tagsOf } from '../relay/bare-worker.js'
import type { BareWorkerPorts, BareWorkerTags } from '../relay/bare-worker.js'
import { deliverPort } from '../relay/deliver-port.js'
import type { ControlEvent, PortTransport } from '../relay/port-transport.js'
import type { RequestGrantCaller } from '../ipc-validation.js'

/** What `bare.run` resolves to over CONTROL_CHANNEL. Deliberately not a `BareWorker`: its streams do not survive structured clone, and the bytes travel over the four ports PORT_CHANNEL delivers, each tagged as named here. */
export interface BareWorkerDescriptor {
  readonly id: string
  readonly streams: BareWorkerTags
}

/** What `bare.awaitExit` answers: the exit, or that the process is still running and the page asks again. */
export type BareExitAnswer = { readonly exited: true, readonly exit: BareExit } | { readonly exited: false }

const STREAMS = ['ipc', 'stdin', 'stdout', 'stderr'] as const

/** Mints the four ports, wires the relay, and hands each port to the calling frame, or releases the worker trying. */
async function deliverBareWorker (origin: string, worker: FailableBareWorker, event: ControlEvent, transport: PortTransport): Promise<BareWorkerDescriptor> {
  const pairs = { ipc: transport.createPortPair(), stdin: transport.createPortPair(), stdout: transport.createPortPair(), stderr: transport.createPortPair() }
  const ports: BareWorkerPorts = { ipc: pairs.ipc.port1, stdin: pairs.stdin.port1, stdout: pairs.stdout.port1, stderr: pairs.stderr.port1 }
  const relay = createBareWorkerRelay({
    origin,
    worker,
    ports,
    registry: transport.bare,
    readWindowBytes: LIMITS.readWindowBytes,
    writeWindowBytes: LIMITS.writeWindowBytes
  })
  // A port that never reaches the frame means the app never learns the worker's id and can never close it, so this is
  // the last chance to stop the process (handle-contracts.ts: a resource is released exactly once, always).
  const abandon = async (reason: string): Promise<never> => {
    relay.stop('internal')
    try {
      await worker.close()
    } catch {
      // The handle table owns the release and has been told; nothing further to do here.
    }
    throw fail('internal', reason)
  }
  const tags = tagsOf(worker.id)
  for (const stream of STREAMS) {
    await deliverPort({ origin, handleId: tags[stream], frame: event.senderFrame, port2: pairs[stream].port2, abandon })
  }
  return { id: worker.id, streams: tags }
}

/** `bare.*`'s dispatch cases. */
export async function dispatchBare (
  broker: Broker,
  origin: string,
  method: BareControlMethod,
  payload: unknown,
  event: ControlEvent,
  transport: PortTransport | undefined,
  caller: RequestGrantCaller,
  /** Fires when the page's call has run past its budget, so nobody will hear the answer. */
  abandoned: AbortSignal,
  /** How the calling page leaves: a worker is a process that dials by itself, so a page in a tunnel, or of unknown way, starts none. */
  way: CallWay = 'own'
): Promise<unknown> {
  switch (method) {
    case 'bare.run': {
      const parsed = parseBareRunParams(payload)
      if (!parsed.ok) throw fail('invalid', `bare.run: ${parsed.problem}`)
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      if (way !== 'own') throw fail('unavailable', 'this page goes through a tunnel, and a worker reaches the network itself, outside it')
      const worker = await broker.bare.run(origin, parsed.params.entry, parsed.params.args, caller, abandoned)
      // A yes given after the page's budget still starts the process: stopped here, since its id would reach nobody.
      if (abandoned.aborted) {
        await worker.close()
        throw fail('timeout', 'bare.run was abandoned before the worker started')
      }
      return await deliverBareWorker(origin, worker, event, transport)
    }
    case 'bare.paths': {
      return await broker.bare.paths(origin, caller)
    }
    // A silent no-op for an id this origin was never handed, as net.close is (T11c): the answer must not say whether the id exists.
    case 'bare.close': {
      if (!isBareHandleParams(payload)) throw fail('invalid', 'bare.close requires { id: string }')
      await transport?.bare.get(origin, payload.id)?.close()
      return undefined
    }
    case 'bare.kill': {
      if (!isBareKillParams(payload)) throw fail('invalid', "bare.kill requires { id: string, signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP' }")
      const entry = transport?.bare.get(origin, payload.id)
      return entry === undefined ? false : await entry.kill(payload.signal)
    }
    // A long poll, as web.awaitClose is: each wait ends after BARE_EXIT_POLL_MS and the page asks again. An id that is no
    // longer registered was released after its exit, which the page already learned from an earlier answer.
    case 'bare.awaitExit': {
      if (!isBareHandleParams(payload)) throw fail('invalid', 'bare.awaitExit requires { id: string }')
      const entry = transport?.bare.get(origin, payload.id)
      if (entry === undefined) throw fail('closed', 'this worker has been released')
      const exit = await entry.awaitExit(BARE_EXIT_POLL_MS)
      return exit === undefined ? { exited: false } : { exited: true, exit }
    }
    default: {
      const unrouted: never = method
      throw fail('internal', `unrouted bare control method: ${unrouted as string}`)
    }
  }
}
