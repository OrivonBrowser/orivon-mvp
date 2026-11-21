// The browser's end of one host's channel: calls to the integration, and the requests it makes back. Who is speaking is the
// declaration the pool bound the port to, taken from `principal` and never from a message. Nothing here reaches `partiesOf`:
// the adapter that asks for a call hands in the context the call serves, and the integration is sent its depth and deadline only.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf, satisfiesCode } from '../../broker/policy/standard-code.js'
import { untilEnded } from '../../broker/transport/dispatch/use.js'
import { answerRuleBroken, measureClonedBytes } from '../../broker/transport/use-validation.js'
import type { CodeHandleSpec, UseAuthorization, UseCall, UseRouter } from '../../broker/use-contracts.js'
import { USE_LIMITS } from '../../contracts/index.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { ACCOUNT_CODE } from '../../integrations/dependency-graph.js'
import { parseFromIntegration } from '../../integrations/host-protocol.js'
import type { FromIntegration, ToIntegration } from '../../integrations/host-protocol.js'
import type { LineSink } from '../../integrations/progress-line.js'
import { nested, topLevel } from '../../standards/call-context.js'
import type { CallContext, CallLane } from '../../standards/call-context.js'
import { createAgentMembers, createAgentSteps } from './channel-agent.js'
import type { ChannelAgentDeps } from './channel-agent.js'
import { withoutCcipRead } from './channel-ccip.js'
import { DEADLINE_WORDS, createFailureLog } from './channel-failure-log.js'
import { createPostingWindow, placesFor } from './channel-lane.js'
import { linesOf, passLine } from './channel-progress.js'
import type { CallLines } from './channel-progress.js'
import { createInboundStream, createOutboundStreams, failureOf } from './channel-streams.js'
import type { InboundStream, PreparedStream } from './channel-streams.js'

/** Calls to the integration, and requests from it, in flight at once. */
export const MAX_IN_FLIGHT = 32
/** The requests (`use` and `call-code`) the integration may make: a burst, then a steady rate. */
export const REQUEST_BUCKET = { capacity: 128, perSecond: 64 } as const
/** How long a call waits, after the host came up (its port connected), for the document to provide the code. */
export const PROVIDE_WAIT_MS = 3_000

/** The broker's doors for this host's principal, already bound to it. */
export interface ChannelDoors {
  handleFor (code: string, options: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null
  authorize (code: string, fn: string, args: readonly unknown[], chainRoot?: string): UseAuthorization
  checkResult (code: string, fn: string, value: unknown): boolean
  /** Whether the person has switched off the standard that defines `code`, read at every request: the Account's door answers outside `handleFor` and `authorize`, so it asks the switch itself, and gives no handle while it is off (the broker's own answer is the same `null` and tells the report). */
  standardOff (code: string): boolean
  /** Throws `unavailable`, with the switch's words, while `standardOff(code)`: for a host the Account's door is offered to, which holds the right to the Account and is told why it waits. */
  requireStandardOn (code: string): void
}

/**
 * The Account's door for an integration a site runs for itself (`../wallet/account-specific-door.ts`), bound to this host's principal. The Account
 * is the browser's alone, so the broker never lets an integration use it; a host this door is given for is answered here instead, and only here.
 */
export interface ChannelAccountDoor {
  /** The functions the host's `use('ACCOUNT_0_1')` is given, or null when this integration is not one a site runs for itself now. */
  readonly offers: () => readonly string[] | null
  readonly call: (call: { readonly fn: string, readonly args: readonly unknown[], readonly serves: CallContext | undefined, readonly signal: AbortSignal }) => Promise<unknown>
}

export interface ChannelDeps extends ChannelAgentDeps {
  readonly principal: Principal
  /** Posts a message to the document: a plain structured clone, no transfer list. */
  readonly send: (message: ToIntegration) => void
  /** The broker's router: it holds `hasProvider` and `call` and cannot make an internal call. */
  readonly router: UseRouter
  readonly doors: ChannelDoors
  /** What the pinned declaration provides and uses: the document may narrow the first and never widen it. */
  readonly declared: { readonly provides: readonly string[], readonly uses: readonly string[] }
  /** The functions of a code, as the standard names them for the groups the code covers. */
  readonly functionsOf: (code: string) => readonly string[]
  /** The module code a provided code belongs to (a profile removed). */
  readonly moduleOf: (code: string) => string | undefined
  readonly strike: (reason: string) => void
  /** Where a line about a call that failed goes, for the person who reads the log: one line for each, within the allowance of `createHostConsoleLimit`. Without it nothing is written. */
  readonly log?: (message: string) => void
  /** The component's background instance ended by itself, in this failure or by returning. */
  readonly backgroundEnded?: (failure: OrivonErrorCode | undefined) => void
  /** The document's implementation of a declared code lacks functions the standard defines: the code was refused whole and nothing is routed to it. Told with no functions each time a document provides the code, so a note an earlier host left is taken back. */
  readonly lacks?: (code: string, missing: readonly string[]) => void
  readonly now?: () => number
  readonly provideWaitMs?: number
  /** Settles when the port is connected to the document: the provide-wait window starts then, not when the channel is made. */
  readonly connected?: Promise<unknown>
  readonly account?: ChannelAccountDoor
}

/** A call the browser asks the integration to answer. */
export interface InboundCall {
  /** The module code the router routed. */
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  readonly depth: number
  readonly deadlineAt: number
  /** Fires when the asker no longer wants the answer. */
  readonly signal: AbortSignal
  /** The call as the browser holds it: nested calls the integration makes while answering are made inside it. Never sent. */
  readonly serves: CallContext
  /** Where main relays the lines the integration says of this call, when the call serves a page load someone may watch; without it, main drops them. Nothing of it is sent. */
  readonly progress?: LineSink
  readonly lane?: CallLane
}

export interface IntegrationChannel {
  /** Resolves to what the integration replied. Rejects with the code the integration reported, or `unavailable`, `timeout`, `closed` or `limit` from the browser's own checks. */
  call (call: InboundCall): Promise<unknown>
  /** Reads one message that arrived on the port. */
  receive (data: unknown): void
  /** The host is gone: every call in flight, in either direction, ends. */
  close (): void
  /** The declared codes the document has provided. */
  provided (): readonly string[]
}

interface Pending {
  readonly serves: CallContext
  /** The call as a log line names it: the code the document provided and the function. */
  readonly what: string
  /** Where the lines said of this call go, and the pace they are taken at. */
  readonly lines: CallLines
  /** Aborts when the call ends in any way, which withdraws the calls made inside it. */
  readonly ended: AbortController
  readonly finish: (outcome: { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly error: unknown }) => void
  /** The integration answered with a stream: the call is over for its asker, whose router now reads the stream, and over for the browser when the stream ends. */
  readonly begin: () => InboundStream
  /** Set by `begin`. */
  inbound: InboundStream | undefined
}

export function createChannel (deps: ChannelDeps): IntegrationChannel {
  const { principal, router, doors, declared } = deps
  const now = deps.now ?? Date.now
  const opened = now()
  const provideWaitMs = deps.provideWaitMs ?? PROVIDE_WAIT_MS
  const pending = new Map<number, Pending>()
  const outbound = new Set<number>()
  const closing = new AbortController()
  const agentSteps = createAgentSteps(principal, deps.agent, deps.agentOf, closing.signal, now)
  const waiters = new Set<() => void>()
  const turns = createPostingWindow()
  const failures = createFailureLog(principal, deps.log, now)
  // Without a connection to wait on the host is young from the start; with one, calls wait until it settles and then for the window.
  let youngUntil = deps.connected === undefined ? opened + provideWaitMs : Infinity
  let provides: readonly string[] = []
  /** The codes the document has told this start what it lacks of. */
  const noted = new Set<string>()
  let nextId = 1
  let closed = false
  let tokens: number = REQUEST_BUCKET.capacity
  let refilledAt = opened

  const send = (message: ToIntegration): boolean => {
    if (closed) return false
    try {
      deps.send(message)
      return true
    } catch (error) {
      deps.strike(`a message could not be posted to the host: ${String(error)}`)
      return false
    }
  }

  const takeToken = (): boolean => {
    const time = now()
    tokens = Math.min(REQUEST_BUCKET.capacity, tokens + Math.max(0, time - refilledAt) * REQUEST_BUCKET.perSecond / 1000)
    refilledAt = time
    if (tokens < 1) return false
    tokens -= 1
    return true
  }

  /** The declared code the document provided that answers `fn` of the module `code`, or undefined. */
  const providedFor = (code: string, fn: string): string | undefined =>
    provides.find((candidate) => deps.moduleOf(candidate) === code && deps.functionsOf(candidate).includes(fn))

  /** Waits for the document to provide the code, only while the host is young: a later call finds it provided or answers `unavailable`. */
  async function awaitProvided (code: string, fn: string, deadlineAt: number): Promise<string | undefined> {
    while (!closed && providedFor(code, fn) === undefined && now() < Math.min(deadlineAt, youngUntil)) {
      const until = Math.min(deadlineAt, youngUntil)
      await new Promise<void>((resolve) => {
        const wake = (): void => { clearTimeout(timer); waiters.delete(wake); resolve() }
        const timer = setTimeout(wake, Math.min(until - now(), 2 ** 31 - 1))
        timer.unref?.()
        waiters.add(wake)
      })
    }
    return providedFor(code, fn)
  }

  function call (request: InboundCall): Promise<unknown> {
    return (async () => {
      if (closed) throw fail('unavailable', 'the host is gone')
      const target = await awaitProvided(request.code, request.fn, request.deadlineAt)
      if (closed) throw fail('unavailable', 'the host is gone')
      if (target === undefined) throw failures.ended(`${request.code}.${request.fn}`, 'unavailable', 'the integration has not provided this code: its document did not call provide for it', 'the integration has not provided this code')
      if (request.signal.aborted) throw fail('closed', 'the call is no longer wanted')
      if (pending.size + turns.waiting() >= placesFor(request.lane, MAX_IN_FLIGHT)) throw failures.ended(`${target}.${request.fn}`, 'limit', 'too many calls in flight on this host', 'too many calls in flight on this host')
      let id = 0
      return await new Promise<unknown>((resolve, reject) => {
        const ended = new AbortController()
        const turn = turns.turn(request.lane)
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish: Pending['finish'] = (outcome) => {
          if (!turn.end()) return
          pending.delete(id)
          clearTimeout(timer)
          request.signal.removeEventListener('abort', onAbandoned)
          ended.abort()
          if (outcome.ok) resolve(outcome.value)
          else reject(outcome.error)
        }
        const cancel = (error: unknown): void => {
          held.inbound?.fail(error)
          finish({ ok: false, error })
          if (turn.posted()) send({ type: 'cancel', id })
        }
        const onAbandoned = (): void => { failures.withdrawn(held.what, request.deadlineAt); cancel(fail('closed', 'the call is no longer wanted')) }
        const held: Pending = {
          serves: request.serves,
          what: `${target}.${request.fn}`,
          lines: linesOf(request.progress),
          ended,
          finish,
          inbound: undefined,
          // The router bounds a stream by the time it waits for an item and the time it runs, so the call's own deadline timer goes.
          begin: () => {
            clearTimeout(timer)
            const stream = createInboundStream({ id, send, release: () => { finish({ ok: true, value: undefined }) }, strike: deps.strike })
            held.inbound = stream
            resolve(stream.stream)
            return stream
          }
        }
        timer = setTimeout(() => { cancel(failures.ended(held.what, 'timeout', DEADLINE_WORDS, 'the call took too long')) }, Math.max(0, request.deadlineAt - now()))
        timer.unref?.()
        request.signal.addEventListener('abort', onAbandoned, { once: true })
        turn.start(() => {
          id = nextId++
          pending.set(id, held)
          if (!send({ type: 'call', id, code: target, fn: request.fn, args: [...request.args], depth: request.depth, deadlineAt: request.deadlineAt })) finish({ ok: false, error: fail('unavailable', 'the call could not be posted to the host') })
        }, (error) => { finish({ ok: false, error }) })
      })
    })()
  }

  function answer (id: number, outcome: { readonly ok: true, readonly value: unknown } | ReturnType<typeof failureOf>): void {
    send(outcome.ok ? { type: 'answer', id, ok: true, value: outcome.value } : { type: 'answer', id, ok: false, code: outcome.code, ...(outcome.platformCode === undefined ? {} : { platformCode: outcome.platformCode }) })
  }

  /** Whether the entry declares `code` in `uses`, or declares a code that serves it. */
  const declaresUse = (code: string): boolean => declared.uses.some((used) => satisfiesCode(used, code))

  function onReply (message: Extract<FromIntegration, { type: 'reply' }>): void {
    const held = pending.get(message.id)
    if (held === undefined) {
      // A call that ended already (the deadline, a cancel) is answered late by an honest page; an id never issued is not.
      if (message.id >= nextId) deps.strike('a reply to a call the browser never made')
      return
    }
    if (held.inbound !== undefined) {
      deps.strike('a second reply to a call')
      return
    }
    if (!message.ok) {
      failures.replied(held.what, message.code, message.detail)
      held.finish({ ok: false, error: fail(message.code, 'the integration reported a failure') })
      return
    }
    if ('stream' in message) {
      held.begin()
      return
    }
    if (measureClonedBytes(message.value, USE_LIMITS.resultBytes) === null) {
      deps.strike('a reply that is not plain data within the size a result may have')
      held.finish({ ok: false, error: fail('unavailable', 'the reply was not data the browser accepts') })
      return
    }
    held.finish({ ok: true, value: message.value })
  }

  /** A line of a call the document is answering goes to the sink of the load that call serves; a call that ended, a call nobody listens to and a flood are dropped. */
  function onProgress (message: Extract<FromIntegration, { type: 'progress' }>): void {
    const held = pending.get(message.id)
    if (held === undefined) {
      // A call that ended already is answered late by an honest page; an id never issued is not.
      if (message.id >= nextId) deps.strike('a progress line for a call the browser never made')
      return
    }
    passLine(held.lines, now(), message.detail, message.fraction)
  }

  /** The functions the Account's door gives for `code`, or null when `code` is not the Account's or the door is not offered to this host. */
  const accountFunctions = (code: string): readonly string[] | null => moduleCodeOf(code) === ACCOUNT_CODE ? deps.account?.offers() ?? null : null

  function onUse (message: Extract<FromIntegration, { type: 'use' }>): void {
    try {
      if (message.codes.some((code) => !declaresUse(code))) throw fail('denied', 'this code is not one the integration declares')
      const specs = message.codes.map((code): CodeHandleSpec | null => {
        const own = accountFunctions(code)
        if (own !== null && !doors.standardOff(code)) return { code, functions: [...own] }
        const provided = router.hasProvider(code, principal)
        const spec = doors.handleFor(code, { provided, ...(message.groups === undefined ? {} : { groups: message.groups }) })
        if (spec === null) failures.useRefused(code, provided)
        return spec
      })
      answer(message.id, { ok: true, value: specs })
    } catch (error) {
      const failure = failureOf(error)
      failures.note(`use(${message.codes.join(', ')})`, failure.code, failures.wordsOf(error))
      answer(message.id, failure)
    }
  }

  /** A call of the Account, answered by the door and by nothing else; what it serves is the chain of the call the host is answering, never the host's own say. */
  async function callAccount (message: Extract<FromIntegration, { type: 'call-code' }>, door: ChannelAccountDoor): Promise<unknown> {
    const parent = message.serving === undefined ? undefined : pending.get(message.serving)
    const started = now()
    let serves: CallContext | undefined
    if (parent !== undefined) {
      const next = nested(parent.serves, principal, started)
      if (!next.ok) throw fail(next.code, 'the call cannot be made inside this one')
      serves = { ...next.context, onBehalfOf: parent.serves.onBehalfOf ?? parent.serves.caller }
    }
    if (measureClonedBytes(message.args, USE_LIMITS.callPayloadBytes) === null) throw fail('invalid', 'the arguments are not plain data within the size a call may have')
    if (!door.offers()?.includes(message.fn)) throw fail('invalid', 'not a function of this code')
    const deadlineAt = serves?.deadlineAt ?? started + USE_LIMITS.maxCallMs
    const value = await untilEnded(deadlineAt - started, [closing.signal, parent?.ended.signal], async (stop) => await door.call({ fn: message.fn, args: message.args, serves, signal: stop }))
    if (!doors.checkResult(message.code, message.fn, value)) throw fail('unavailable', `${message.fn}: the answer did not have the shape the standard defines`)
    if (answerRuleBroken(message.code, message.fn, value)) throw fail('invalid', `${message.fn}: the answer must set exactly one of its fields`)
    return value
  }

  /** The call the integration asks for with `call-code`, once the browser has checked it and its place among the calls in flight is taken. Throws the refusal. */
  function prepareCall (message: Extract<FromIntegration, { type: 'call-code' }>): PreparedStream & { readonly deadlineAt: number, readonly limitAt: number, readonly chainRoot: string | undefined } {
    if (!declaresUse(message.code)) throw fail('denied', 'this code is not one the integration declares')
    // A request is nested only inside a call this host is answering now; a `serving` it was never sent is a call on its own behalf.
    const parent = message.serving === undefined ? undefined : pending.get(message.serving)
    const started = now()
    let context = topLevel(principal, started, USE_LIMITS.maxCallMs)
    let chainRoot: string | undefined
    if (parent !== undefined) {
      const next = nested(parent.serves, principal, started)
      if (!next.ok) throw fail(next.code, 'the call cannot be made inside this one')
      chainRoot = parent.serves.onBehalfOf ?? parent.serves.caller
      context = { ...next.context, onBehalfOf: chainRoot }
    }
    if (measureClonedBytes(message.args, USE_LIMITS.callPayloadBytes) === null) throw fail('invalid', 'the arguments are not plain data within the size a call may have')
    const args = withoutCcipRead(deps.moduleOf(message.code), message.fn, message.args)
    const authorization = doors.authorize(message.code, message.fn, args, chainRoot)
    const deadlineAt = Math.min(context.deadlineAt, authorization.deadlineAt)
    return { authorization, deadlineAt, limitAt: context.deadlineAt, parentEnded: parent?.ended.signal, chainRoot, routed: { ...context, deadlineAt, code: message.code, fn: message.fn, args: [...args] } }
  }

  /** `agent.plan` and `agent.mode`, which only an AI agent's host has. */
  const agentMembers = createAgentMembers({ door: deps.agent, strike: deps.strike, closing: closing.signal, declaresUse, answer, settled: (id) => { outbound.delete(id) } })

  async function onCallCode (message: Extract<FromIntegration, { type: 'call-code' }>): Promise<void> {
    let authorization: UseAuthorization | undefined
    try {
      if (!declaresUse(message.code)) throw fail('denied', 'this code is not one the integration declares')
      const door = accountFunctions(message.code) === null ? undefined : deps.account
      if (door !== undefined) {
        // The host is offered the door, so it is told why a switched-off Account waits (a host that is not is refused `denied` below, as always); an answer the switch went off during is withheld.
        doors.requireStandardOn(message.code)
        // An AI agent's call of the Account's door meets the floors like any other: a plan first, then the Account's own sheet.
        await agentSteps.ask(message, message.args, [], now() + USE_LIMITS.maxCallMs)
        const value = await callAccount(message, door)
        if (doors.standardOff(message.code)) throw fail('denied', 'this code is not granted to this caller')
        answer(message.id, { ok: true, value })
        return
      }
      const prepared = await agentSteps.after(message, prepareCall(message))
      authorization = prepared.authorization
      const granted = authorization
      let value: unknown
      try {
        value = await untilEnded(prepared.deadlineAt - now(), [closing.signal, granted.signal, prepared.parentEnded], async (stop) => await router.call(prepared.routed, stop))
      } catch (error) {
        if (!granted.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
        throw error
      }
      if (!granted.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
      if (!doors.checkResult(message.code, message.fn, value)) throw fail('unavailable', `${message.fn}: the answer did not have the shape the standard defines`)
      if (answerRuleBroken(message.code, message.fn, value)) throw fail('invalid', `${message.fn}: the answer must set exactly one of its fields`)
      answer(message.id, { ok: true, value: agentSteps.heard(message, value) })
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code !== 'closed') failures.note(`call of ${message.code}.${message.fn}`, failure.code, failures.wordsOf(error))
      answer(message.id, failure)
    } finally {
      authorization?.release()
      outbound.delete(message.id)
    }
  }

  const outStreams = createOutboundStreams({
    router,
    send,
    strike: deps.strike,
    closing: closing.signal,
    prepare: async (message, stop) => {
      // The Account answers through its door and streams nothing.
      if (accountFunctions(message.code) !== null) throw fail('invalid', 'not a function of this code')
      return await agentSteps.after(message, prepareCall(message), stop)
    },
    ended: (id) => { outbound.delete(id) }
  })

  function onLacks (message: Extract<FromIntegration, { type: 'lacks' }>): void {
    if (!declared.provides.includes(message.code) || provides.includes(message.code) || noted.has(message.code)) return
    // The page says it once for a code, and a page that keeps saying it, or alternates what it lacks, is not heard again: this start already told the browser.
    noted.add(message.code)
    deps.lacks?.(message.code, message.missing)
  }

  function onReady (message: Extract<FromIntegration, { type: 'ready' }>): void {
    if (message.provides.some((code) => !declared.provides.includes(code))) deps.strike('it provides a code its declaration does not name')
    provides = declared.provides.filter((code) => message.provides.includes(code))
    for (const code of provides) deps.lacks?.(code, [])
    for (const wake of [...waiters]) wake()
  }

  function receive (data: unknown): void {
    if (closed) return
    const parsed = parseFromIntegration(data)
    if (!parsed.ok) {
      deps.strike(`a message the browser cannot read: ${parsed.reason}`)
      const type = typeof data === 'object' && data !== null ? (data as { type?: unknown }).type : undefined
      if (parsed.id !== undefined && (type === 'use' || type === 'call-code' || type === 'plan' || type === 'mode')) answer(parsed.id, { ok: false, code: 'invalid' })
      return
    }
    const { message } = parsed
    switch (message.type) {
      case 'ready': onReady(message); return
      case 'lacks': onLacks(message); return
      case 'reply': onReply(message); return
      case 'step': {
        const held = pending.get(message.id)
        if (held?.inbound === undefined) {
          if (message.id >= nextId) deps.strike('a step for a stream the browser never opened')
          return
        }
        held.inbound.step(message)
        return
      }
      case 'pull': outStreams.pull(message.id); return
      case 'cancel': outStreams.cancel(message.id); return
      case 'tunnel-opened': return
      case 'progress': onProgress(message); return
      case 'background-ended': deps.backgroundEnded?.(message.failure); return
      case 'use':
      case 'plan':
      case 'mode':
      case 'call-code': {
        if (outbound.has(message.id)) {
          deps.strike('a request with the id of one still in flight')
          answer(message.id, { ok: false, code: 'invalid' })
          return
        }
        if (outbound.size >= MAX_IN_FLIGHT || !takeToken()) {
          answer(message.id, { ok: false, code: 'limit' })
          return
        }
        if (message.type === 'use') {
          onUse(message)
          return
        }
        outbound.add(message.id)
        if (message.type === 'plan') {
          agentMembers.plan(message).catch((error: unknown) => { deps.strike(`a request could not be answered: ${String(error)}`) })
          return
        }
        if (message.type === 'mode') {
          agentMembers.mode(message)
          return
        }
        if (message.stream === true) {
          outStreams.open(message)
          return
        }
        onCallCode(message).catch((error: unknown) => { deps.strike(`a request could not be answered: ${String(error)}`) })
      }
    }
  }

  const wakeAll = (): void => { for (const wake of [...waiters]) wake() }
  deps.connected?.then(
    () => { youngUntil = now() + provideWaitMs; wakeAll() },
    () => { youngUntil = 0; wakeAll() }
  )

  return {
    call,
    receive,
    provided: () => provides,
    close () {
      if (closed) return
      closed = true
      closing.abort()
      outStreams.closeAll()
      turns.close(fail('unavailable', 'the host is gone'))
      for (const held of [...pending.values()]) {
        held.inbound?.fail(fail('unavailable', 'the host is gone'))
        held.finish({ ok: false, error: fail('unavailable', 'the host is gone') })
      }
      for (const wake of [...waiters]) wake()
    }
  }
}
