// The sessions that are open, and which one a call of `respond` is read from. A conversation id names a session for the caller that chose it (two
// callers never share one); a call that carries what the session already holds, and only what is new after it, goes on in that session; any other
// call, and every call without an id, starts a session of its own that is fed the whole conversation as a transcript. There are few sessions and
// an idle one is ended, because each is a running program.
import { failureError } from '../../../standards/llm/failure-words.js'
import type { ModelMessage, ModelRequest } from '../../../standards/llm/model-types.js'
import type { StartupRefusal } from './cli-events.js'
import type { OrivonNative } from '../../../contracts/index.js'
import { ClaudeSession, openSession } from './session.js'
import { answerSignature, fingerprintOf, picturesOf, replayOf, signaturesOf, startsWith, textOf, turnOf, userLine } from './conversation.js'
import { MAX_BUSY_PER_CALLER, MAX_SESSIONS, SESSION_IDLE_MS } from './limits.js'
import type { EffortLevel } from './limits.js'
import type { ModelItem } from '../../../standards/llm/model-types.js'

export interface ManagerDeps {
  readonly native: OrivonNative
  /** The checked program's version for a new session; throws the failure the router is to see when it is not fit to start. */
  readonly version: () => Promise<string>
  readonly now: () => number
  readonly startTimeoutMs?: number
  /** Told why a session was refused at its first event: the program was not what was asked for. */
  readonly onStartRefused?: (why: StartupRefusal) => void
}

/** Whom a session answers: who it counts against, and the space and site id the browser retires it by. */
export interface SessionOwner {
  readonly caller: string
  readonly partition?: string
  readonly siteId?: string
}

export interface Lease {
  readonly session: ClaudeSession
  /** The signatures of the call's messages: with the answer's, what the session holds once the answer is read. */
  readonly signatures: readonly string[]
}

export interface SessionManager {
  /** The session the next answer to `request` is read from, ready to read it. A session runs with one model and one effort: a call that differs in either is answered by another. */
  lease (request: ModelRequest, model: string, effort: EffortLevel | undefined, key: string | undefined, owner?: SessionOwner): Promise<Lease>
  /** Ends the sessions of the spaces and site ids the browser retired (`OrivonIntegrationHost.onForget`); `cleared` retires every space. */
  forget (partitions: readonly string[], cleared: boolean, siteIds: readonly string[]): Promise<void>
  /** The answer was read to its end: the session is kept (a conversation with an id) or ended. */
  finish (lease: Lease, items: readonly ModelItem[], keep: boolean): Promise<void>
  /** The answer failed or was cancelled: the session is ended. */
  drop (session: ClaudeSession): Promise<void>
  open (): number
  /** Ends the sessions idle for too long. */
  sweep (): Promise<void>
  endAll (): Promise<void>
}

const isToolResultFor = (message: ModelMessage, pending: ReadonlyMap<string, unknown>): boolean => message.role === 'tool' && message.toolCallId !== undefined && pending.has(message.toolCallId)

function answerWaiting (session: ClaudeSession, results: readonly ModelMessage[]): void {
  for (const message of results) {
    const images = picturesOf(message)
    session.pending.get(message.toolCallId ?? '')?.answer({ text: textOf(message), isError: false, ...(images.length === 0 ? {} : { images }) })
  }
  for (const [id, call] of session.pending) if (!results.some((message) => message.toolCallId === id)) call.answer({ text: 'no result was returned for this call', isError: true })
  session.pending.clear()
}

export function createSessionManager (deps: ManagerDeps): SessionManager {
  const all = new Set<ClaudeSession>()
  const byKey = new Map<string, ClaudeSession>()
  const owners = new WeakMap<ClaudeSession, SessionOwner>()
  /** The calls of each caller that are still being given a session, counted with the sessions it is being answered in. */
  const leasing = new Map<string, number>()
  const answering = (caller: string): number => [...all].filter((session) => session.busy && owners.get(session)?.caller === caller).length + (leasing.get(caller) ?? 0)

  async function end (session: ClaudeSession): Promise<void> {
    all.delete(session)
    if (session.key !== '' && byKey.get(session.key) === session) byKey.delete(session.key)
    await session.end()
  }

  async function makeRoom (): Promise<void> {
    while (all.size >= MAX_SESSIONS) {
      const idle = [...all].filter((session) => !session.busy).sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
      if (idle === undefined) throw failureError('rate-limit')
      await end(idle)
    }
  }

  /** Whether `session` holds the start of this call and the call adds only what it can go on with; if so, it is made ready. */
  function continues (session: ClaudeSession, request: ModelRequest, fingerprint: string, signatures: readonly string[]): boolean {
    if (session.fingerprint !== fingerprint || !startsWith(signatures, session.signatures)) return false
    const added = request.input.slice(session.signatures.length)
    if (added.length === 0) return false
    if (session.pending.size > 0) {
      if (!added.every((message) => isToolResultFor(message, session.pending))) return false
      answerWaiting(session, added)
      return true
    }
    if (!added.every((message) => message.role === 'user')) return false
    session.send(userLine(turnOf(request.input, session.signatures.length)))
    return true
  }

  async function give (request: ModelRequest, model: string, effort: EffortLevel | undefined, key: string | undefined, owner: SessionOwner | undefined): Promise<Lease> {
    const signatures = signaturesOf(request.input)
    const fingerprint = fingerprintOf(model, effort, request.instructions, request.tools ?? [])
    const kept = key === undefined ? undefined : byKey.get(key)
    if (kept !== undefined) {
      if (kept.busy) throw failureError('rate-limit')
      if (!kept.ended && continues(kept, request, fingerprint, signatures)) {
        kept.busy = true
        return { session: kept, signatures }
      }
      await end(kept)
    }
    await makeRoom()
    const version = await deps.version()
    const session = await openSession({
      native: deps.native,
      version,
      key: key ?? '',
      fingerprint,
      model,
      ...(effort === undefined ? {} : { effort }),
      instructions: request.instructions,
      tools: request.tools ?? [],
      now: deps.now,
      ...(deps.startTimeoutMs === undefined ? {} : { startTimeoutMs: deps.startTimeoutMs }),
      ...(deps.onStartRefused === undefined ? {} : { onStartRefused: deps.onStartRefused })
    })
    session.busy = true
    all.add(session)
    if (owner !== undefined) owners.set(session, owner)
    if (key !== undefined) byKey.set(key, session)
    session.send(userLine(replayOf(request.input)))
    return { session, signatures }
  }

  return {
    async lease (request, model, effort, key, owner) {
      if (owner === undefined) return await give(request, model, effort, key, owner)
      const { caller } = owner
      // Pages of one site that never read their answers must not leave no session for anybody else.
      if (answering(caller) >= MAX_BUSY_PER_CALLER) throw failureError('rate-limit')
      leasing.set(caller, (leasing.get(caller) ?? 0) + 1)
      try {
        return await give(request, model, effort, key, owner)
      } finally {
        const left = (leasing.get(caller) ?? 1) - 1
        if (left === 0) leasing.delete(caller)
        else leasing.set(caller, left)
      }
    },
    async forget (partitions, cleared, siteIds) {
      await Promise.all([...all].filter((session) => {
        const owner = owners.get(session)
        if (owner === undefined) return false
        if (owner.siteId !== undefined && siteIds.includes(owner.siteId)) return true
        return owner.partition !== undefined && (cleared || partitions.includes(owner.partition))
      }).map(end))
    },
    async finish (lease, items, keep) {
      const { session } = lease
      if (!keep || session.key === '' || session.ended) {
        await end(session)
        return
      }
      session.signatures = [...lease.signatures, answerSignature(items)]
      session.busy = false
      session.lastUsedAt = deps.now()
    },
    drop: end,
    open: () => all.size,
    async sweep () {
      const limit = deps.now() - SESSION_IDLE_MS
      await Promise.all([...all].filter((session) => !session.busy && session.lastUsedAt < limit).map(end))
    },
    async endAll () {
      await Promise.all([...all].map(end))
    }
  }
}
