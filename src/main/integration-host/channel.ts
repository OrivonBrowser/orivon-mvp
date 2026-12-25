// The browser's end of one host's channel: calls to the integration, and the requests it makes back. Who is speaking is the
// declaration the pool bound the port to, taken from `principal` and never from a message. Nothing here reaches `partiesOf`:
// the adapter that asks for a call hands in the context the call serves, and the integration is sent its depth and deadline only.
import { fail } from '../../broker/errors.js'
import { moduleCodeOf, satisfiesCode } from '../../broker/policy/standard-code.js'
import { untilEnded } from '../../broker/transport/dispatch/use.js'
import { answerRuleBroken, measureClonedBytes } from '../../broker/transport/use-validation.js'
import type { CodeHandleSpec, UseAuthorization } from '../../broker/use-contracts.js'
import type { ProvedAnswer } from '../../broker/use-contracts.js'
import { USE_LIMITS } from '../../contracts/index.js'
import { ACCOUNT_CODE } from '../../integrations/dependency-graph.js'
import { parseFromIntegration } from '../../integrations/host-protocol.js'
import type { FromIntegration, ToIntegration } from '../../integrations/host-protocol.js'
import { NO_DEADLINE, armDeadline, hasDeadline, nested, topLevel, OVERDUE } from '../../standards/call-context.js'
import type { CallContext } from '../../standards/call-context.js'
import { createAgentMembers, createAgentSteps } from './channel-agent.js'
import type { ChannelAgentDeps } from './channel-agent.js'
import { resolvesNames, tunnelNotLeftBy, withoutCcipRead } from './channel-ccip.js'
import { DEADLINE_WORDS, RETIRED_WORDS, createFailureLog } from './channel-failure-log.js'
import { createPostingWindow, placesFor } from './channel-lane.js'
import { createProvisions } from './channel-provisions.js'
import { callsInFlight } from './calls-in-flight.js'
import { servedCall } from './channel-pending.js'
import type { Pending } from './channel-pending.js'
import { createTokenBucket } from './channel-bucket.js'
import { createRetiredSpaces } from './channel-retired.js'
import { linesOf, passLine } from './channel-progress.js'
import type { CallLines } from './channel-progress.js'
import { createRowFetches, rowAskOf } from './channel-row-fetch.js'
import { createInboundStream, createOutboundStreams, failureOf } from './channel-streams.js'
import { reportedFailure, unsent } from './channel-words.js'
import type { InboundStream, PreparedStream } from './channel-streams.js'
import type { ChannelAccountDoor, ChannelDeps, InboundCall, IntegrationChannel } from './channel-types.js'
export type { ChannelAccountDoor, ChannelDeps, ChannelDoors, HostLogSink, InboundCall, IntegrationChannel } from './channel-types.js'

/** Calls to the integration in flight at once, the ones held in main among them (`channel-lane.ts` says how many of these a page the person opened keeps). */
export const MAX_IN_FLIGHT = 64
/** Requests from the integration (`use`, `call-code`) in flight at once. */
export const MAX_REQUESTS_IN_FLIGHT = 32
/** The requests (`use` and `call-code`) the integration may make: a burst, then a steady rate. */
export const REQUEST_BUCKET = { capacity: 128, perSecond: 64 } as const
/** How often the report facts a document states are taken, apart from its requests, so a burst of calls never drops what a bug report states. Past it the newest waits for room. */
export const REPORT_BUCKET = { capacity: 16, perSecond: 4 } as const
/** How long a call waits, after the host came up (its port connected), for the document to provide the code. */
export const PROVIDE_WAIT_MS = 3_000

export function createChannel (deps: ChannelDeps): IntegrationChannel {
  const { principal, router, doors, declared } = deps
  const now = deps.now ?? Date.now
  const opened = now()
  const pending = new Map<number, Pending>()
  const outbound = new Set<number>()
  const closing = new AbortController()
  const agentSteps = createAgentSteps(principal, deps.agent, deps.agentOf, closing.signal, now)
  const turns = createPostingWindow()
  const retired = createRetiredSpaces()
  const failures = createFailureLog(principal, deps.log, now, deps.installCheck === true, deps.privateSession === true)
  let nextId = 1
  let closed = false
  const provisions = createProvisions(deps, now, opened, deps.provideWaitMs ?? PROVIDE_WAIT_MS, () => closed)
  const takeToken = deps.takeToken ?? createTokenBucket(now, REQUEST_BUCKET, opened)
  const takeReportToken = deps.takeReportToken ?? createTokenBucket(now, REPORT_BUCKET, opened)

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

  function call (request: InboundCall): Promise<unknown> {
    const routed = retired.mark()
    return (async () => {
      if (closed) throw fail('unavailable', 'the host is gone')
      const target = await provisions.awaitProvided(request.code, request.fn, request)
      if (closed) throw fail('unavailable', 'the host is gone')
      if (target === undefined) {
        const holds = provisions.holdsCode(request.code)
        const error = failures.notProvided(`${request.code}.${request.fn}`, request, holds ? 'holds-the-code' : provisions.starting() ? 'starting' : 'silent')
        // A document that provided every code and gave no such function leaves it to the next provider: nothing was sent, so a write is passed on as a read is.
        throw holds ? unsent(error) : error
      }
      if (request.signal.aborted) throw fail('closed', 'the call is no longer wanted')
      if (pending.size + turns.waiting() >= placesFor(request.lane, MAX_IN_FLIGHT)) throw failures.ended(`${target}.${request.fn}`, 'limit', 'too many calls in flight on this host', 'too many calls in flight on this host')
      let id = 0
      return await new Promise<unknown>((resolve, reject) => {
        const ended = new AbortController()
        const turn = turns.turn(request.lane)
        const answered = callsInFlight.hold(principal, deps.route)
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish: Pending['finish'] = (outcome) => {
          if (!turn.end()) return
          answered()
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
        const onAbandoned = (): void => { failures.withdrawn(held.what, request.signal.reason === OVERDUE ? now() : request.deadlineAt); cancel(fail('closed', 'the call is no longer wanted')) }
        const held: Pending = {
          serves: request.serves,
          what: `${target}.${request.fn}`,
          lines: linesOf(request.progress),
          ended,
          proven: request.proven,
          endpoint: request.row?.endpoint,
          deadlineAt: request.deadlineAt,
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
        // A call with no deadline has no timer: the asker leaving, the document answering and the host closing end it.
        timer = armDeadline(request.deadlineAt, now(), () => { cancel(failures.ended(held.what, 'timeout', DEADLINE_WORDS, 'the call took too long')) })
        timer?.unref?.()
        request.signal.addEventListener('abort', onAbandoned, { once: true })
        turn.start(() => {
          // A stamp retired while the call waited (in the window, or for the host to start) is refused here: the integration would keep what it writes under it, and is never told that stamp again.
          if (retired.refuses(request.partition, routed) || retired.refusesId(request.siteId, routed)) {
            finish({ ok: false, error: failures.ended(held.what, 'unavailable', RETIRED_WORDS, 'the space this call served was retired') })
            return
          }
          id = nextId++
          pending.set(id, held)
          if (!send({ type: 'call', id, code: target, fn: request.fn, args: [...request.args], depth: request.depth, deadlineAt: request.deadlineAt, ...(request.proof === undefined ? {} : { proof: request.proof }), ...(request.row === undefined ? {} : { row: rowAskOf(request.row) }), ...(request.partition === undefined ? {} : { partition: request.partition }), ...(request.siteId === undefined ? {} : { siteId: request.siteId }), ...(request.passedOver === undefined ? {} : { passedOver: request.passedOver }) })) finish({ ok: false, error: fail('unavailable', 'the call could not be posted to the host') })
        }, (error) => { finish({ ok: false, error }) })
      })
    })()
  }

  function answer (id: number, outcome: { readonly ok: true, readonly value: unknown, readonly proven?: boolean, readonly block?: number } | ReturnType<typeof failureOf>): void {
    send(outcome.ok ? { type: 'answer', id, ok: true, value: outcome.value, ...(outcome.proven === undefined ? {} : { proven: outcome.proven }), ...(outcome.block === undefined ? {} : { block: outcome.block }) } : { type: 'answer', id, ok: false, code: outcome.code, ...(outcome.platformCode === undefined ? {} : { platformCode: outcome.platformCode }) })
  }

  /** Whether the entry declares `code` in `uses`, or declares a code that serves it. */
  const declaresUse = (code: string): boolean => declared.uses.some((used) => satisfiesCode(used, code))

  /** What the integration said of how it stands: the browser's rules judge it, and a flood of them is dropped as a flood of requests is refused. */
  function onCondition (message: Extract<FromIntegration, { type: 'condition' }>): void {
    if (!takeToken()) {
      failures.note('condition', 'limit', 'too many requests, so this report was dropped')
      return
    }
    deps.condition?.(message.id, message.words, message.standing)
  }

  /** The newest statement waiting for room in the report bucket. Each one takes the place of the one before, so only the newest is owed. */
  let heldFacts: Extract<FromIntegration, { type: 'report' }> | undefined
  let factsTimer: ReturnType<typeof setTimeout> | undefined

  function passFacts (): void {
    factsTimer = undefined
    if (heldFacts === undefined) return
    if (!closed && !takeReportToken()) {
      factsTimer = setTimeout(passFacts, 1_000 / REPORT_BUCKET.perSecond)
      factsTimer.unref?.()
      return
    }
    const { facts, detail } = heldFacts
    heldFacts = undefined
    deps.report?.(facts, detail)
  }

  function onFacts (message: Extract<FromIntegration, { type: 'report' }>): void {
    heldFacts = message
    if (factsTimer === undefined) passFacts()
  }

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
      held.finish({ ok: false, error: reportedFailure(message) })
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
    // The mark is told before the value, so the router hears it while it still waits for this provider.
    if (message.proven === true) {
      try { held.proven?.(message.block) } catch { /* the router's own failure is not the integration's */ }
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

  const servedBy = (serving: number | undefined): Pending | undefined => servedCall(pending, serving, nextId, deps.strike)

  /** A request on the integration's own behalf, which a name resolver's host may not make while it answers a call in a tunnel other than the one it is an instance on (`tunnelNotLeftBy`): it would leave from this computer. Refused, and logged. */
  function refuseOwnBehalfInTunnel (message: Extract<FromIntegration, { type: 'call-code' }>): void {
    const tunnel = deps.answersOnCallRoute === true ? tunnelNotLeftBy([...pending.values()].map((held) => held.serves), deps.route) : undefined
    if (tunnel !== undefined) throw failures.ended(`call of ${message.code}.${message.fn}`, 'closed', `a request on its own behalf was refused while it answers a call in the ${tunnel} tunnel, which this host is not an instance on`, 'this request is not made inside the call being answered')
  }

  /** The functions the Account's door gives for `code`, or null when `code` is not the Account's or the door is not offered to this host. */
  const accountFunctions = (code: string): readonly string[] | null => moduleCodeOf(code) === ACCOUNT_CODE ? deps.account?.offers() ?? null : null

  function onUse (message: Extract<FromIntegration, { type: 'use' }>): void {
    try {
      if (message.codes.some((code) => !declaresUse(code))) throw fail('denied', 'this code is not one the integration declares')
      const specs = message.codes.map((code): CodeHandleSpec | null => {
        const own = accountFunctions(code)
        if (own !== null && !doors.standardOff(code)) {
          // The host arms no timer of its own for these, as this channel arms none.
          const noDeadline = own.filter((fn) => deps.deadlineMsOf(code, fn) === undefined)
          return { code, functions: [...own], ...(noDeadline.length === 0 ? {} : { noDeadline }) }
        }
        const provided = router.hasProvider(code, principal)
        return failures.useAnswered(code, provided, doors.handleFor(code, { provided, ...(message.groups === undefined ? {} : { groups: message.groups }) }))
      })
      answer(message.id, { ok: true, value: specs })
    } catch (error) {
      answer(message.id, failures.refused(`use(${message.codes.join(', ')})`, error))
    }
  }

  /** A call of the Account, answered by the door and by nothing else; what it serves is the chain of the call the host is answering, never the host's own say. */
  async function callAccount (message: Extract<FromIntegration, { type: 'call-code' }>, door: ChannelAccountDoor): Promise<unknown> {
    const parent = servedBy(message.serving)
    const started = now()
    let serves: CallContext | undefined
    if (parent !== undefined) {
      const next = nested(parent.serves, principal, started)
      if (!next.ok) throw fail(next.code, 'the call cannot be made inside this one')
      serves = { ...next.context, onBehalfOf: parent.serves.onBehalfOf ?? parent.serves.caller, ...(next.context.tunnel === undefined && deps.route !== undefined ? { tunnel: deps.route } : {}) }
    }
    if (measureClonedBytes(message.args, USE_LIMITS.callPayloadBytes) === null) throw fail('invalid', 'the arguments are not plain data within the size a call may have')
    if (!door.offers()?.includes(message.fn)) throw fail('invalid', 'not a function of this code')
    // Its own function's deadline bounds a call inside one that has none, and a call that serves no chain is held to the longest a call may take (the door refuses it).
    const own = deps.deadlineMsOf(message.code, message.fn)
    const deadlineAt = Math.min(serves?.deadlineAt ?? started + USE_LIMITS.maxCallMs, own === undefined ? NO_DEADLINE : started + own)
    const value = await untilEnded(deadlineAt - started, [closing.signal, parent?.ended.signal], async (stop) => await door.call({ fn: message.fn, args: message.args, serves, signal: stop }))
    if (!doors.checkResult(message.code, message.fn, value)) throw fail('unavailable', `${message.fn}: the answer did not have the shape the standard defines`)
    if (answerRuleBroken(message.code, message.fn, value)) throw fail('invalid', `${message.fn}: the answer must set exactly one of its fields`)
    return value
  }

  /** The call the integration asks for with `call-code`, once the browser has checked it and its place among the calls in flight is taken. Throws the refusal. */
  function prepareCall (message: Extract<FromIntegration, { type: 'call-code' }>): PreparedStream & { readonly deadlineAt: number, readonly limitAt: number, readonly chainRoot: string | undefined } {
    if (!declaresUse(message.code)) throw fail('denied', 'this code is not one the integration declares')
    // A request is nested only inside a call this host is answering now; one that names no call is on the integration's own behalf, and one that names a call that is over is refused.
    const parent = servedBy(message.serving)
    if (parent === undefined) refuseOwnBehalfInTunnel(message)
    const started = now()
    let inside: CallContext | undefined
    let chainRoot: string | undefined
    if (parent !== undefined) {
      const next = nested(parent.serves, principal, started)
      if (!next.ok) throw fail(next.code, 'the call cannot be made inside this one')
      chainRoot = parent.serves.onBehalfOf ?? parent.serves.caller
      inside = { ...next.context, onBehalfOf: chainRoot, ...(next.context.tunnel === undefined && deps.route !== undefined ? { tunnel: deps.route } : {}) }
    }
    if (measureClonedBytes(message.args, USE_LIMITS.callPayloadBytes) === null) throw fail('invalid', 'the arguments are not plain data within the size a call may have')
    const args = withoutCcipRead(deps.moduleOf(message.code), message.fn, message.args, parent !== undefined && resolvesNames(deps.declared.provides))
    const authorization = doors.authorize(message.code, message.fn, args, chainRoot)
    // A call on the integration's own behalf may last the longest a call may, and one to a function with no deadline as long as the Account takes.
    const context = inside ?? topLevel(principal, started, hasDeadline(authorization.deadlineAt) ? USE_LIMITS.maxCallMs : undefined, undefined, undefined, undefined, undefined, deps.route ?? deps.nodeRoute?.())
    const deadlineAt = Math.min(context.deadlineAt, authorization.deadlineAt)
    return { authorization, deadlineAt, limitAt: context.deadlineAt, parentEnded: parent?.ended.signal, chainRoot, routed: { ...context, deadlineAt, code: message.code, fn: message.fn, args: [...args], ...(message.proof === undefined ? {} : { proof: message.proof }) } }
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
        // An AI agent's call of the Account's door meets the floors like any other.
        // The person's answer to the floors is bound as a call is, and by nothing for a function of an Account that declares no deadline.
        await agentSteps.ask(message, message.args, [], deps.deadlineMsOf(message.code, message.fn) === undefined ? NO_DEADLINE : now() + USE_LIMITS.maxCallMs)
        const value = await callAccount(message, door)
        if (doors.standardOff(message.code)) throw fail('denied', 'this code is not granted to this caller')
        answer(message.id, { ok: true, value })
        return
      }
      const prepared = await agentSteps.after(message, prepareCall(message))
      authorization = prepared.authorization
      const granted = authorization
      let routed: unknown
      try {
        routed = await untilEnded(prepared.deadlineAt - now(), [closing.signal, granted.signal, prepared.parentEnded], async (stop) => await router.call(prepared.routed, stop))
      } catch (error) {
        if (!granted.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
        throw error
      }
      if (!granted.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
      // A call that asked for proof is answered with the value and what the provider said of it; the value is checked as any is.
      const proved = message.proof === undefined ? undefined : routed as ProvedAnswer
      const value = proved === undefined ? routed : proved.value
      if (!doors.checkResult(message.code, message.fn, value)) throw fail('unavailable', `${message.fn}: the answer did not have the shape the standard defines`)
      if (answerRuleBroken(message.code, message.fn, value)) throw fail('invalid', `${message.fn}: the answer must set exactly one of its fields`)
      answer(message.id, { ok: true, value: agentSteps.heard(message, value), ...(proved === undefined ? {} : { proven: proved.proven, ...(proved.block === undefined ? {} : { block: proved.block }) }) })
    } catch (error) {
      answer(message.id, failures.refused(`call of ${message.code}.${message.fn}`, error))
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

  const rowFetches = createRowFetches({ send, callOf: (serving) => pending.get(serving) === undefined ? undefined : { endpoint: pending.get(serving)?.endpoint, ended: pending.get(serving)!.ended.signal, deadlineAt: pending.get(serving)!.deadlineAt }, takeToken, strike: deps.strike, closing: closing.signal, now })

  function receive (data: unknown): void {
    if (closed) return
    const parsed = parseFromIntegration(data)
    if (!parsed.ok) {
      deps.strike(`a message the browser cannot read: ${parsed.reason}`)
      const type = typeof data === 'object' && data !== null ? (data as { type?: unknown }).type : undefined
      if (parsed.id !== undefined && (type === 'use' || type === 'call-code' || type === 'plan' || type === 'mode')) answer(parsed.id, { ok: false, code: 'invalid' })
      if (parsed.id !== undefined && type === 'row-fetch') send({ type: 'row-fetched', id: parsed.id, ok: false, code: 'invalid' })
      return
    }
    const { message } = parsed
    switch (message.type) {
      case 'ready':
        if (message.atOnce !== undefined) turns.answers(message.atOnce)
        provisions.onReady(message)
        return
      case 'lacks': provisions.onLacks(message); return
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
      case 'forgot': { const heard = forgetting.get(message.id); forgetting.delete(message.id); heard?.(true); return }
      case 'progress': onProgress(message); return
      case 'condition': onCondition(message); return
      case 'report': onFacts(message); return
      case 'row-fetch': rowFetches.handle(message); return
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
        if (outbound.size >= MAX_REQUESTS_IN_FLIGHT || !takeToken()) {
          // A stream has no answer: its refusal is what its first read is told.
          if (message.type === 'call-code' && message.stream === true) outStreams.refuse(message.id)
          else answer(message.id, { ok: false, code: 'limit' })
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

  /** The forgets sent that the page's handler has not yet said it received, by the id of the message: each is told true once the handler has received them, false when the host exits first. */
  const forgetting = new Map<number, (heard: boolean) => void>()

  return {
    call,
    receive,
    forget: (spaces, cleared, siteIds) => {
      retired.retire(cleared === true || siteIds === undefined ? spaces : [...spaces, ...siteIds], cleared === true)
      const id = nextId++
      if (!send({ type: 'forget', id, partitions: [...spaces], ...(cleared === true ? { all: true as const } : {}), ...(cleared === true || siteIds === undefined || siteIds.length === 0 ? {} : { siteIds: [...siteIds] }) })) return false
      return new Promise<boolean>((resolve) => { forgetting.set(id, resolve) })
    },
    provided: provisions.provided,
    leftOut: provisions.leftOut,
    close () {
      if (closed) return
      closed = true
      closing.abort()
      clearTimeout(factsTimer)
      passFacts()
      for (const heard of [...forgetting.values()]) heard(false)
      forgetting.clear()
      outStreams.closeAll()
      turns.close(fail('unavailable', 'the host is gone'))
      for (const held of [...pending.values()]) {
        held.inbound?.fail(fail('unavailable', 'the host is gone'))
        held.finish({ ok: false, error: fail('unavailable', 'the host is gone') })
      }
      provisions.wakeAll()
    }
  }
}
