// Keeps the verifier host running (process-supervisor.ts) and answers for it
// while it is down: a request is a message with an id, a reply the host's
// answer to it.

import type { FetchRoute, FromHost, HeldName, HostConfig, HostReplies, HostRequest, LightClientState, RelayFromHost, SourceHeldNotice } from '../../protocols/verifier-host/protocol.js'
import type { LoadSteps } from '../../protocols/resolution/progress.js'
import { creditsUnknownResolver, isFromHost, isHostReplyValue } from './host-messages.js'
import { copyOfLoadSteps } from './load-steps-check.js'
import { MAX_REPLIED_NAMES, NO_REPLIES, creditsUnaskedRow, handleForm, heldToReplied } from './reader-claims.js'
import type { RepliedClaims, Unreplied } from './reader-claims.js'
import { ProcessSupervisor } from './process-supervisor.js'
import type { HostProcess, IdleCause, ProcessDeps, ProcessEvents } from './process-supervisor.js'

export type { HostProcess }

export interface SupervisorEvents extends ProcessEvents {
  listening: (fingerprint: string) => void
  status: (status: LightClientState) => void
  checkpoint: (root: string, timestamp: number) => void
  ipnsSequence: (key: string, sequence: string) => void
  /** How many IPNS names the host keeps findable for pages now (`names-kept`), said at every change and once when it starts. */
  namesKept?: (count: number) => void
  /** Every name sites keep put again, whole, said at every change (`names-held`): main saves it for the next start. */
  namesHeld?: (held: readonly HeldName[]) => void
  /** A mount needs the local node of a kind, by its name. */
  nodeWanted?: (node: string) => void
  nameScheme: (host: string, scheme: string) => void
  /** A load of a site was held back from a source nothing can check, and the person is to be asked (`source-held`). */
  sourceHeld?: (notice: SourceHeldNotice) => void
  /** The steps a page load of `host` in `partition` over `route` has taken so far, whole (`load-progress`); the last one of a load says it ended. */
  loadProgress?: (host: string, partition: string, route: FetchRoute, steps: LoadSteps) => void
  /** A resolution began or stopped waiting on a standard code (`code-wait`), whom it serves in the host's words. */
  codeWait?: (wait: { readonly id: number, readonly code: string, readonly onBehalfOf: string, readonly state: 'start' | 'end' }) => void
  /** The host asks a source that runs as a page for one step of a load (`gather-call`); the answer goes back with `send`. */
  gatherCall?: (message: Extract<FromHost, { type: 'gather-call' }>) => void
  /** The host no longer waits for the answer to a `gather-call`. */
  gatherCancel?: (id: number) => void
  /** The host asks the active row of an address scheme for one step of a load (`protocol-call`); the answer goes back with `send`. */
  protocolCall?: (message: Extract<FromHost, { type: 'protocol-call' }>) => void
  /** The host no longer waits for the answer to a `protocol-call`. */
  protocolCancel?: (id: number) => void
  /** What the host has read from a local node, by its name: reads in flight and bytes read this session. */
  nodeTraffic?: (node: string, active: number, bytes: number) => void
  /** The host asks an Ethereum node or an installed name resolver main reaches for it (`code-call`); the answer goes back as `code-reply`. */
  codeCall?: (call: Omit<Extract<FromHost, { type: 'code-call' }>, 'type'>) => void
  /** The host no longer waits for the answer to a call it asked. */
  codeCancel?: (id: number) => void
  /** What Gnosis Chain's light client is doing (`gnosis-status`): it runs only while something reads the chain, so it is `off` most of the time. */
  gnosisStatus?: (status: LightClientState) => void
  /** Gnosis Chain's light client is starting and asks for a checkpoint (`checkpoint-wanted`); the answer goes back with `send`. */
  checkpointWanted?: (message: Extract<FromHost, { type: 'checkpoint-wanted' }>) => void
  /** The names main last gave the host's name resolvers: a record is credited only to one of them. Absent: none, so none is. */
  integrationNames?: () => ReadonlySet<string>
  /** What main replied to the calls to name resolvers, per name and row, since the host started: a `provedBy` of the host's naming a provider it did not reply with, and a record it credits to a row main did not reply for, are held as the provider nobody rated. Absent: none, so none is. */
  repliedReaders?: RepliedClaims
  /** The host hands the shell a request for a host the shell serves, or says it wrote some of the answer, or that the client left. */
  relay?: (message: RelayFromHost) => void
  /** The host asks for the addresses of a name as the name relay finds them, and waits for `address-answer`. */
  addressLookup?: (id: number, host: string) => void
  /** The host asks whether the word of the installed reader behind row `row` counts as the check of what it serves, and waits for `reader-word-answer`. */
  readerWord?: (id: number, row: string) => void
  /** The host has put the set of origins in the shell's announcement number `seq` in force. */
  servesApplied?: (seq: number) => void
  /** The host is gone or asleep: every request it handed the shell is waiting for nothing. */
  abandoned?: () => void
}

export type SupervisorDeps = ProcessDeps<HostConfig, SupervisorEvents>

export const REQUEST_TIMEOUT_MS = 5_000

/**
 * What a request is rejected with when the browser put the host to sleep under it (`idle()`: a source or a setting changed), as against the host failing or not answering: nothing was
 * lost but the host's process, so a caller whose request is a read may ask again, and a request that writes must not (`verifier-requests.ts`). `forgetting`: the person asked for the sleep
 * to clear what the host held, and nothing may start the host again to answer.
 */
export class HostIdleError extends Error {
  override readonly name = 'HostIdleError'
  constructor (message: string, readonly forgetting: boolean) { super(message) }
}

interface Pending {
  kind: HostRequest['kind']
  request: HostRequest
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

export class HostSupervisor extends ProcessSupervisor<HostConfig, FromHost, SupervisorEvents> {
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  constructor (deps: SupervisorDeps) {
    super(deps, { noun: 'verifier host', log: '[verifier]' })
  }

  protected accepts (message: unknown): message is FromHost {
    // The host runs every untrusted parser this app has.
    return isFromHost(message)
  }

  /** Whether a refused `load-progress` was said in the log already: the host sends one at every change of a load, so a host that gets it wrong would fill the log. */
  private saidLoadProgress = false

  protected override dropped (message: unknown): void {
    if (typeof message !== 'object' || message === null || (message as { type?: unknown }).type !== 'load-progress') { super.dropped(message); return }
    if (this.saidLoadProgress) return
    this.saidLoadProgress = true
    console.error('[verifier] dropped a malformed load-progress message from the verifier host; the ones after it are dropped without a line')
  }

  /** Which kinds of held claim were said in the log since the host started: one line of each, so a host that gets it wrong fills no log. */
  private readonly unrepliedSaid = new Set<'handle' | 'row' | 'bounded' | 'unasked'>()

  /**
   * Says once for each host, and for each kind, that a claim of it was held: the principal main answered as and the form of a handle, never a name or a site. A claim held because main keeps the replies of
   * a bounded number of names only is said as that: main cannot tell a host that lied from a name it forgot, so the line says neither.
   */
  private readonly saidUnreplied = (what: Unreplied): void => {
    const kind = what.bounded ? 'bounded' : what.kind
    if (this.unrepliedSaid.has(kind)) return
    this.unrepliedSaid.add(kind)
    if (what.bounded) {
      console.error(`[verifier] main keeps what it replied to internal:verifier for the last ${String(MAX_REPLIED_NAMES)} names only, and the host asked about more since it started, so a page the host says was proved through providers, for a name main has no reply for, is held as proved by a provider nobody rated, and at Level 1 at most when it names a row; main cannot tell a host that lied from a name it forgot`)
    } else if (what.kind === 'row') {
      console.error('[verifier] the host credited a record to no name resolver row, or to one that no reply of main to internal:verifier answered for that name; the page is held as proved by a provider nobody rated')
    } else {
      console.error(`[verifier] the host named a provider that no reply of main to internal:verifier named, a handle of the form ${handleForm(what.handle)}; the page is held as proved by a provider nobody rated`)
    }
  }

  protected override abandon (reason: string, idle?: IdleCause): void {
    this.unrepliedSaid.clear()
    this.deps.events.abandoned?.()
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      pending.reject(idle === undefined ? new Error(reason) : new HostIdleError(reason, idle.forgetting))
    }
  }

  /**
   * Rejects when the host is down, exits first, or does not answer in time: a reply that never comes is the failure to expect.
   * When the caller gives up (`signal`) or the deadline passes, the host is told to stop the request's work. A request the caller
   * gave up on stays open until the host answers, which it does as soon as the work has stopped, or until the deadline: the
   * caller's count of work in flight then stays true. A reply that comes after the deadline is dropped.
   */
  async request<K extends HostRequest['kind']> (request: Extract<HostRequest, { kind: K }>, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal): Promise<HostReplies[K]> {
    signal?.throwIfAborted()
    if (this.starting !== undefined) await this.starting
    signal?.throwIfAborted()
    const child = this.child
    if (child === undefined) {
      // A host put to sleep between the caller's wait for it and this request is the same sleep as one under a request in flight.
      const slept = this.sleptFor
      throw slept === undefined ? new Error('the verifier host is not running') : new HostIdleError('the verifier host is not running', slept.forgetting)
    }
    const id = this.nextId++
    return await new Promise<HostReplies[K]>((resolve, reject) => {
      let told = false
      const stopAtHost = (): void => {
        if (told || !this.pending.has(id)) return
        told = true
        try {
          child.postMessage({ type: 'cancel', id })
        } catch {
          // A host that is gone has nothing left to stop.
        }
      }
      const finished = (): void => { signal?.removeEventListener('abort', stopAtHost) }
      this.pending.set(id, {
        kind: request.kind,
        request,
        resolve: (value) => { finished(); resolve(value as HostReplies[K]) },
        reject: (error) => { finished(); reject(error) }
      })
      this.setTimer(() => {
        if (!this.pending.has(id)) return
        stopAtHost()
        this.pending.delete(id)
        finished()
        reject(new Error(`the verifier host did not answer ${request.kind} within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      signal?.addEventListener('abort', stopAtHost, { once: true })
      child.postMessage({ type: 'request', id, request })
    })
  }

  protected receive (message: FromHost): void {
    const { events } = this.deps
    switch (message.type) {
      case 'listening': events.listening(message.fingerprint); break
      case 'failed':
        // A host that cannot serve would otherwise live on, syncing a light client nothing can use.
        this.fail(`the verifier host could not ${message.stage === 'listen' ? 'listen on its port' : 'start'}: ${message.message}`, true)
        break
      case 'status': events.status(message.status); break
      case 'gnosis-status': events.gnosisStatus?.(message.status); break
      case 'checkpoint': events.checkpoint(message.root, message.timestamp); break
      case 'ipns-sequence': events.ipnsSequence(message.key, message.sequence); break
      case 'node-wanted': events.nodeWanted?.(message.node); break
      case 'names-kept': events.namesKept?.(message.count); break
      case 'names-held': events.namesHeld?.(message.held); break
      case 'node-traffic': events.nodeTraffic?.(message.node, message.active, message.bytes); break
      case 'shell-serves-applied': events.servesApplied?.(message.seq); break
      case 'name-scheme': events.nameScheme(message.host, message.scheme); break
      case 'source-held': events.sourceHeld?.(message); break
      case 'load-progress': events.loadProgress?.(message.host, message.partition, message.route, copyOfLoadSteps(message.steps)); break
      case 'code-wait': events.codeWait?.({ id: message.id, code: message.code, onBehalfOf: message.onBehalfOf, state: message.state }); break
      case 'code-call': {
        const { type: _type, ...call } = message
        events.codeCall?.(call)
        break
      }
      case 'code-cancel': events.codeCancel?.(message.id); break
      case 'gather-call': events.gatherCall?.(message); break
      case 'gather-cancel': events.gatherCancel?.(message.id); break
      case 'protocol-call': events.protocolCall?.(message); break
      case 'protocol-cancel': events.protocolCancel?.(message.id); break
      case 'checkpoint-wanted': events.checkpointWanted?.(message); break
      case 'address-lookup': events.addressLookup?.(message.id, message.host); break
      case 'reader-word': events.readerWord?.(message.id, message.row); break
      case 'relay-request':
      case 'relay-abort':
      case 'relay-wrote': events.relay?.(message); break
      case 'reply': {
        const pending = this.pending.get(message.id)
        if (pending === undefined) return
        this.pending.delete(message.id)
        if (!message.ok) { pending.reject(new Error(message.message)); break }
        // The id alone says which request this answers; only its own kind's
        // shape is accepted, so a reply cannot hand a `provenance` waiter
        // something only `mount` or `status` could truthfully answer.
        if (!isHostReplyValue(pending.kind, message.value)) {
          console.error(`[verifier] dropped a malformed ${pending.kind} reply from the host`)
          pending.reject(new Error(`the verifier host answered ${pending.kind} with something that is not one`))
          break
        }
        if (creditsUnknownResolver(pending.kind, message.value, events.integrationNames?.() ?? new Set())) {
          console.error(`[verifier] dropped a ${pending.kind} reply from the host that credits a record to a resolver main did not name`)
          pending.reject(new Error(`the verifier host answered ${pending.kind} with a record from a resolver that is not installed`))
          break
        }
        const claims = events.repliedReaders ?? NO_REPLIES
        if (creditsUnaskedRow(pending.request, message.value, claims)) {
          if (!this.unrepliedSaid.has('unasked')) {
            this.unrepliedSaid.add('unasked')
            console.error(`[verifier] dropped a ${pending.kind} reply from the host that credits a record to no name resolver row, or to one that no reply of main to internal:verifier answered for that name; the host sends none that is honest`)
          }
          pending.reject(new Error(`the verifier host answered ${pending.kind} with a record from a row main did not ask`))
          break
        }
        pending.resolve(heldToReplied(pending.request, message.value, claims, this.saidUnreplied))
      }
    }
  }
}
