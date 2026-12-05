// The provider an installed integration that runs as a page or a component in a host of its own answers through: it asks the host's channel, checks what comes back, and
// collapses every failure to `unavailable`, so the router walks on to the next provider; a write function's failure is `timeout`, since the write may have left. 'invalid', 'timeout' and 'limit' come
// only from the browser's own checks (a read's `limit` also from the function that found the request too large), and 'invalid' from a function that declined the call on purpose (`orivonIntegration.refusal`), which ends the router's walk for a read as for a write;
// a provider can never pass a 'denied' off as the asker's revoked grant. That holds for a function that streams as for one that does not: every read of the
// integration's stream that fails, before its first item or after, is told to the router as the call path's failure is, and so is an item or a final value that breaks the shape or the
// bytes the standard sets, which also costs the integration a strike. Plain TypeScript.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { answerRuleBroken } from '../../broker/transport/use-validation.js'
import { conditionWordsOf, isDeclined } from '../../integrations/condition-report.js'
import { streamChecker, type StreamChecker } from '../../standards/call-shape.js'
import type { FunctionSpec } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { CallContext } from '../../standards/call-context.js'
import { OFFICIAL_FUNCTION_REACH } from '../integrations/reach-tables.js'
import { noteWrongForm } from './answer-form-notes.js'
import { chainNamesOf } from './chain-names.js'
import { failedSaying } from './failure-words.js'
import { isPageLimit, reportedWords, unsent, wasUnsent } from '../integration-host/channel-words.js'
import type { IntegrationChannel } from '../integration-host/channel.js'
import type { TunnelKind } from '../route/route-state.js'
import type { CodeProvider, ProviderContext, ProviderStream, ServedParties } from './standard-router.js'

export interface IntegrationProviderOptions {
  readonly principal: Principal
  readonly name: string
  readonly where: string
  /** The module codes the pinned declaration provides, never what the document claims. */
  readonly codes: readonly string[]
  /** For a keyed code, the namespaces or record types the row serves. */
  readonly keys?: readonly string[]
  /** For each of those codes, the groups of its functions the pinned declaration provides: a call outside them is never routed here. */
  readonly groups?: CodeProvider['groups']
  /** The channel of the integration's host, starting the host when none runs. */
  /** The channel of the host of `principal`, started when none runs: its instance on `route` when one is given. */
  readonly channelFor: (principal: Principal, route?: TunnelKind) => Promise<IntegrationChannel>
  /** Whom a context the router handed out serves. Only main code that holds the router has it, and what it returns never leaves this file. */
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  /**
   * Throws `unavailable` for a call whose parties this integration's own route cannot serve: its requests would leave by a route that is
   * not the one of the site or app the call serves. Asked before the host is, so nothing has been sent and the router walks on.
   */
  /** Which host answers a call that serves `parties`: the tunnel of the instance it must be, none for the integration's own host. Throws `unavailable` when no host can (`serveRoute`). */
  readonly serves?: (parties: ServedParties) => TunnelKind | undefined
  /**
   * Asked for a call the integration's own host answers (`serves` named no instance): when the call serves a tunnel, the host holds a call it was handed for it, and the end it returns is called
   * once the call, or the stream it answers with, is over. A host that holds one is ended when its route moves, so its next connection never leaves by the new route. `moved` is what the hold
   * calls when that happens, whether the host is answering the call or the call still waits for the host to start: the call is then over, and never handed to a host that started on the new route.
   */
  readonly holding?: (parties: ServedParties, moved: () => void) => (() => void) | undefined
  readonly registry: Pick<StandardRegistryView, 'checkResult' | 'lookup'>
  readonly strike: (principal: Principal, reason: string) => void
}

const unavailable = (message: string): Error => fail('unavailable', message)

/** Whether the function sends something out: its group is a write section, whoever defined the code, or the official table says so. */
function writes (registry: IntegrationProviderOptions['registry'], code: string, fn: string): boolean {
  if (OFFICIAL_FUNCTION_REACH[`${code}.${fn}`] === 'writes') return true
  const module = registry.lookup(code)
  const spec = module !== null && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  return spec !== undefined && module?.groups[spec.group]?.section === 'write'
}

/** The checker of one stream of `fn`, the router's own, or null when the module does not declare `fn` as a function that streams its result. */
function checkerOf (registry: IntegrationProviderOptions['registry'], code: string, fn: string): StreamChecker | null {
  const module = registry.lookup(code)
  return module !== null && Object.hasOwn(module.functions, fn) ? streamChecker(module.functions[fn] as FunctionSpec) : null
}

const isStream = (value: unknown): value is ProviderStream =>
  typeof value === 'object' && value !== null && typeof (value as Partial<ProviderStream>)[Symbol.asyncIterator] === 'function'

/**
 * What a call the integration declined on purpose (`orivonIntegration.refusal`) is to the router: `invalid`, whose walk ends there for a read as for a write. It is no strike: the service said no, and nothing
 * was done, so no later provider is handed the call's bytes by mistake and none is asked.
 */
const declinedCall = (): Error => fail('invalid', 'the integration declined the call')

/** What any failure of the integration is to the router: `unavailable`, or for a function that writes `timeout`, since `unavailable` would hand the same bytes to the next provider. */
function collapsed (registry: IntegrationProviderOptions['registry'], code: string, fn: string): Error {
  return writes(registry, code, fn) ? fail('timeout', 'the call took too long') : unavailable('the integration could not answer')
}

/**
 * `stream` with every failure of a read told as `collapsed` says, whatever code the integration wore it in, and so is a step that breaks the
 * shape or the bytes the standard sets (`broken` says so, and strikes), which the router would end with `invalid` or `limit` and so end its walk.
 * Cancelling reaches the integration's own iterator, and a read that fails because the asker left is ignored by the router, which ends the
 * stream with the asker's own reason.
 */
function collapsedStream (stream: ProviderStream, failure: () => Error, broken: (step: unknown) => boolean): ProviderStream {
  return {
    [Symbol.asyncIterator] () {
      let inner: AsyncIterator<unknown, unknown, undefined>
      try { inner = stream[Symbol.asyncIterator]() } catch { throw failure() }
      let over = false
      let started = false
      return {
        next: async () => {
          let step: IteratorResult<unknown, unknown>
          // A refusal before the first item ends the router's walk as it does for a plain call; once an item has gone out no other provider can take over, so it is a failure like any other.
          try { step = await inner.next() } catch (error) { throw isDeclined(error) && !started ? declinedCall() : failure() }
          started = true
          if (over) return step
          if (broken(step)) throw failure()
          if (step.done === true) over = true
          return step
        },
        return: async (value) => await (inner.return?.(value) ?? { done: true, value })
      }
    }
  }
}

/** `stream`, whose every end (its last item, a failure, a cancel) ends the hold that `holding` took. */
function holdingUntilOver (stream: ProviderStream, end: () => void): ProviderStream {
  return {
    [Symbol.asyncIterator] () {
      const inner = stream[Symbol.asyncIterator]()
      return {
        next: async () => {
          try {
            const step = await inner.next()
            if (step.done === true) end()
            return step
          } catch (error) {
            end()
            throw error
          }
        },
        return: async (value) => {
          end()
          return await (inner.return?.(value) ?? { done: true, value })
        }
      }
    }
  }
}

/** Whether `step` breaks the shape or the bytes the standard sets, judged as the router judges the step of a stream. */
function stepBroken (checker: StreamChecker, step: unknown): boolean {
  try {
    if (typeof step !== 'object' || step === null) return true
    const { done, value } = step as Partial<IteratorResult<unknown, unknown>>
    return !(done === true ? checker.final(value) : checker.item(value)).ok
  } catch {
    return true
  }
}

export function createIntegrationProvider (options: IntegrationProviderOptions): CodeProvider {
  const { principal } = options
  return {
    id: principal,
    name: options.name,
    where: options.where,
    codes: options.codes,
    servesTunnel: true,
    ...(options.keys === undefined ? {} : { keys: options.keys }),
    ...(options.groups === undefined ? {} : { groups: options.groups }),
    async call (code, fn, args, context) {
      // Nothing has left yet, so a refusal is `unavailable` even for a write: `timeout` would end the router's walk before a provider that can carry the call.
      const parties = options.partiesOf(context)
      const route = parties === undefined ? undefined : options.serves?.(parties)
      const left = new AbortController()
      const ends = parties === undefined || route !== undefined ? undefined : options.holding?.(parties, () => { left.abort() })
      let handedOver = false
      try {
        if (parties === undefined) throw unavailable('the call is not one the browser made')
        const chainNames = chainNamesOf(options.registry.lookup(code), fn, args, parties.names)
        const serves: CallContext = { caller: parties.caller, ...(parties.onBehalfOf === undefined ? {} : { onBehalfOf: parties.onBehalfOf }), ...(parties.sender === undefined ? {} : { sender: parties.sender }), ...(context.lane === undefined ? {} : { lane: context.lane }), ...(parties.tunnel === undefined ? {} : { tunnel: parties.tunnel }), ...(parties.lines === undefined ? {} : { lines: parties.lines }), ...(parties.readThrough === undefined ? {} : { readThrough: parties.readThrough }), ...(chainNames === undefined ? {} : { names: chainNames }), depth: context.depth, deadlineAt: context.deadlineAt }
        const channel = await options.channelFor(principal, route)
        // The route of the host moved while the call waited for it: the host that came is on the new route, and the call is not handed to it. Nothing was sent, so even a write is `unavailable`.
        if (left.signal.aborted) throw unsent(unavailable('the route of the integration\'s host moved while the call waited for it'))
        const value = await channel.call({ code, fn, args, depth: context.depth, deadlineAt: context.deadlineAt, signal: ends === undefined ? context.signal : AbortSignal.any([context.signal, left.signal]), serves, ...(context.proof === undefined ? {} : { proof: context.proof }), ...(context.row === undefined ? {} : { row: context.row }), ...(parties.progress === undefined ? {} : { progress: parties.progress }), ...(context.lane === undefined ? {} : { lane: context.lane }), proven: (block) => { context.prove?.(block) } })
        // A function that streams is answered with the channel's stream, which the router reads and checks item by item; one plain value is no stream.
        const checker = checkerOf(options.registry, code, fn)
        if (checker !== null) {
          if (!isStream(value)) {
            options.strike(principal, `${fn} answered one value, and the standard defines a stream`)
            throw unavailable('the answer was not a stream')
          }
          const checked = collapsedStream(value, () => collapsed(options.registry, code, fn), (step) => {
            if (!stepBroken(checker, step)) return false
            options.strike(principal, `${fn} streamed something that is not the shape the standard defines, or past the bytes a stream may carry`)
            return true
          })
          handedOver = true
          return ends === undefined ? checked : holdingUntilOver(checked, ends)
        }
        // The router would throw `invalid` outside its walk for an answer that breaks a rule the shape cannot state, and end the walk with it.
        if (!options.registry.checkResult(code, fn, value).ok || answerRuleBroken(code, fn, value)) {
          options.strike(principal, `${fn} answered something that is not the shape the standard defines`)
          noteWrongForm(code, fn)
          throw unavailable('the answer did not have the shape the standard defines')
        }
        return value
      } catch (error) {
        if (isDeclined(error)) throw declinedCall()
        // The document gave no such function (it left the group out): nothing was sent, so the next provider is handed the call, a write included.
        if (wasUnsent(error)) throw unavailable('the integration does not answer this function')
        // A request the function itself found too large for it is `limit`, which ends the walk: the asker narrows it and asks again (a write is `timeout`, as every write failure is).
        if (isPageLimit(error) && !writes(options.registry, code, fn)) throw fail('limit', 'the request asks for more than the integration answers at once')
        // The words the integration gave reach the asker under its name, bounded as a report's words are, and only for a read: a function that writes answers `timeout`, which carries none.
        const words = conditionWordsOf(reportedWords(error))
        if (words !== undefined && !writes(options.registry, code, fn)) throw failedSaying(`${options.name}: ${words}`)
        throw collapsed(options.registry, code, fn)
      } finally {
        if (!handedOver) ends?.()
      }
    }
  }
}
