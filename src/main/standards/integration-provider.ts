// The provider an installed integration that runs as a page or a component in a host of its own answers through: it asks the host's channel, checks what comes back, and
// collapses every failure to `unavailable`, so the router walks on to the next provider; a write function's failure is `timeout`, since the write may have left. 'invalid', 'timeout' and 'limit' come
// only from the browser's own checks, and 'invalid' from a function that declined the call on purpose (`orivonIntegration.refusal`) and 'limit' from one that reached a limit it keeps
// (`orivonIntegration.limit`), which end the router's walk for a read as for a write; a provider can never pass a 'denied' off as the asker's revoked grant. The words an integration gave
// for any of these (`conditionWordsOf`) reach the asker under its name, for a function that writes as for one that reads. That holds for a function that streams as for one that does not: every read of the
// integration's stream that fails, before its first item or after, is told to the router as the call path's failure is, and so is an item or a final value that breaks the shape or the
// bytes the standard sets, which also costs the integration a strike. Plain TypeScript.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { answerRuleBroken } from '../../broker/transport/use-validation.js'
import { conditionWordsOf, isDeclined, isLimited, isUnsentWrite } from '../../integrations/condition-report.js'
import { streamChecker, type StreamChecker } from '../../standards/call-shape.js'
import type { FunctionSpec } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { CallContext } from '../../standards/call-context.js'
import { OFFICIAL_FUNCTION_REACH } from '../integrations/reach-tables.js'
import { noteWrongForm } from './answer-form-notes.js'
import { isPageWords } from './page-words.js'
import { chainNamesOf } from './chain-names.js'
import { answeredByRow, endedUnsent, isAnsweredByRow } from './error-marks.js'
import { failedSaying } from './failure-words.js'
import { reportedWords, unsent, wasUnsent } from '../integration-host/channel-words.js'
import { hostIdOf } from '../integration-host/host-pool.js'
import { holdsText } from './id-tripwire.js'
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
  /** Whether the pinned declaration can do no more than read (`only-reads.ts`). */
  readonly onlyReads?: boolean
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
   * The stamp of the space the browser keeps for the site `parties` is, handed on as `IntegrationCallContext.partition`; none for a call the browser or an integration made on its own behalf.
   * Asked before the host is started, and a throw refuses the call `unavailable`: a call its site cannot be named a space for starts nothing and the router walks on. Asked again once the host's channel is held, and that answer is the stamp the call carries, so the
   * stamp of a call that waited for a sleeping host is never one retired while it waited; a throw then is the same refusal.
   */
  readonly partitionOf?: (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined
  /**
   * The id of the site `parties` serve (`IntegrationCallContext.siteId`), named and recorded for the host `host` (by `hostIdOf`), none for a call that serves no site. Asked once the host's channel is held, in the turn the call is
   * posted in, so the id of a call that waited for a sleeping host is never one a Delete ended while it waited; a throw refuses the call `unavailable`, with nothing sent. The router refuses and strikes an answer that holds it.
   */
  readonly siteIdFor?: (parties: ServedParties, host: string) => string | undefined
  /** The top-level site whose space `parties` serve, which the sender counts the keeps of the integration for (`../integration-host/forget-sender.ts`). */
  readonly siteOf?: (parties: ServedParties) => string | undefined
  /**
   * Told each stamp `partitionOf` hands `principal`, so the one sender of what the browser retired (`../integration-host/forget-sender.ts`) tells it of those and no other, with whether the call may leave data
   * under it, the top-level site it is for when it names one, and the route of the host asked. It is awaited once the host is started and before the call is sent, and a throw or a rejection refuses the call
   * `unavailable`: a keep the site has no share left for sends nothing, and the router walks on.
   */
  readonly handed?: (principal: Principal, partition: string, call: { readonly code: string, readonly writes: boolean, readonly site?: string }, route?: TunnelKind) => void | Promise<void>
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

/**
 * Waits for the record of the stamp this call hands, and refuses the call when the record is refused (a throw or a rejection): nothing has been sent, so the router walks on, a write included, since
 * `unavailable` leaves no doubt that the integration was not asked.
 */
async function recorded (record: () => void | Promise<void>): Promise<void> {
  try {
    await record()
  } catch {
    throw unsent(unavailable('the integration cannot hold more for the site this call serves'))
  }
}

/**
 * What the asker is told of the words an integration gave for a failure: one line of plain text of at most 80 characters (`conditionWordsOf`) under the integration's name, so they are read as
 * its own and never as the browser's, or undefined when there are none. The few words the browser itself puts to a page (`page-words.ts`) are told as they are, since a page acts on them.
 */
function sayingOf (name: string, given: string | undefined): string | undefined {
  if (isPageWords(given)) return given
  const words = conditionWordsOf(given)
  return words === undefined ? undefined : `${name}: ${words}`
}

/** The stamp of the space `parties` serve, or `unavailable` when the browser cannot name one: nothing has left yet, so the walk goes on even for a write, and the host is not started for it. */
function spaceOf (options: IntegrationProviderOptions, parties: ServedParties, call: { readonly code: string, readonly writes: boolean }): string | undefined {
  try {
    return options.partitionOf?.(parties, call)
  } catch {
    throw unavailable('the space of the site this call serves cannot be named')
  }
}

/** Tells the sender `partition` is handed to `principal`'s host on `route`, with the site it is for; a throw or a rejection is a refusal of the keep (`recorded`). */
function handedSpace (options: IntegrationProviderOptions, principal: Principal, parties: ServedParties, partition: string, call: { readonly code: string, readonly writes: boolean }, route: TunnelKind | undefined): void | Promise<void> {
  if (options.handed === undefined) return
  const site = options.siteOf?.(parties)
  return options.handed(principal, partition, { ...call, ...(site === undefined ? {} : { site }) }, route)
}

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
 * was done, so no later provider is handed the call's bytes by mistake and none is asked. The asker reads `saying` when the integration gave words, else the browser's own.
 */
const declinedCall = (saying?: string): Error => saying === undefined ? fail('invalid', 'the integration declined the call') : failedSaying(saying, 'invalid')

/** What a call the integration said reached a limit it keeps for its asker (`orivonIntegration.limit`) is to the router: `limit`, whose walk ends there for a read as for a write. The asker reads `saying` when the integration gave words, else the browser's own. */
const limitedCall = (saying?: string): Error => saying === undefined ? fail('limit', 'the integration reached a limit') : failedSaying(saying, 'limit')

/**
 * What a call the integration said sent and kept nothing (`orivonIntegration.unsent`) is to the router: `unavailable`, as any failure of a read is. A write it ends as well (`endedUnsent`): no other provider is
 * handed what a write names, which only the provider asked may hold. The asker reads `saying` when the integration gave words, else the browser's own.
 */
function unsentCall (write: boolean, saying?: string): Error {
  const error = saying === undefined ? unavailable('the integration could not answer') : failedSaying(saying)
  return write ? endedUnsent(error) : error
}

/**
 * What any failure of the integration is to the router: `unavailable`, or for a function that writes `timeout`, since `unavailable` would hand the same bytes to the next provider. `saying` is what the
 * integration said of the failure, already put under its name: the asker reads it with either code.
 */
function collapsed (registry: IntegrationProviderOptions['registry'], code: string, fn: string, saying?: string): Error {
  if (writes(registry, code, fn)) return saying === undefined ? fail('timeout', 'the call took too long') : failedSaying(saying, 'timeout')
  return saying === undefined ? unavailable('the integration could not answer') : failedSaying(saying)
}

/** `ending`, the error the asker is told, keeping the mark that the row itself answered when `cause` carries it (`answeredByRow`). */
const keepingAnswer = <E extends Error>(cause: unknown, ending: E): E => isAnsweredByRow(cause) ? answeredByRow(ending) : ending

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
          try { step = await inner.next() } catch (error) { throw keepingAnswer(error, !started && isDeclined(error) ? declinedCall() : !started && isLimited(error) ? limitedCall() : failure()) }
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
    ...(options.onlyReads === true ? { onlyReads: true as const } : {}),
    async call (code, fn, args, context) {
      // Nothing has left yet, so a refusal is `unavailable` even for a write: `timeout` would end the router's walk before a provider that can carry the call.
      const parties = options.partiesOf(context)
      const route = parties === undefined ? undefined : options.serves?.(parties)
      const space = { code, writes: writes(options.registry, code, fn) }
      // Named before the host is started only to refuse a call whose space cannot be named, with nothing started; the stamp the host is handed is named again once it is up.
      const named = parties === undefined ? undefined : spaceOf(options, parties, space)
      const left = new AbortController()
      const ends = parties === undefined || route !== undefined ? undefined : options.holding?.(parties, () => { left.abort() })
      let handedOver = false
      let refused: unknown
      let siteId: string | undefined
      const throwIfMoved = (): void => {
        // The route of the host moved while the call waited: the host that came is on the new route, and the call is not handed to it. Nothing was sent, so even a write is `unavailable`.
        if (left.signal.aborted) throw unsent(unavailable('the route of the integration\'s host moved while the call waited for it'))
      }
      try {
        if (parties === undefined) throw unavailable('the call is not one the browser made')
        const chainNames = chainNamesOf(options.registry.lookup(code), fn, args, parties.names)
        const serves: CallContext = { caller: parties.caller, ...(parties.root === undefined ? {} : { root: parties.root }), ...(parties.onBehalfOf === undefined ? {} : { onBehalfOf: parties.onBehalfOf }), ...(parties.sender === undefined ? {} : { sender: parties.sender }), ...(context.lane === undefined ? {} : { lane: context.lane }), ...(parties.tunnel === undefined ? {} : { tunnel: parties.tunnel }), ...(parties.lines === undefined ? {} : { lines: parties.lines }), ...(parties.readThrough === undefined ? {} : { readThrough: parties.readThrough }), ...(chainNames === undefined ? {} : { names: chainNames }), depth: context.depth, deadlineAt: context.deadlineAt }
        const channel = await options.channelFor(principal, route)
        throwIfMoved()
        // A Delete or a Clear while the host started retired the stamp named before: what the host keeps under that one would be in a space its owner no longer has, so the stamp is named again, only now that the host's channel is held, in the step in which the channel takes its note of what was retired (what the host was told while it started is already counted there, so a call a Clear or a Delete overtook is not posted after it), and that one is told to the sender, with the site it is for, before the integration can see it, and handed on. A refusal there has sent nothing.
        let partition: string | undefined
        if (named !== undefined) {
          try {
            partition = spaceOf(options, parties, space)
            if (partition === undefined) throw unavailable('the space of the site this call serves cannot be named')
          } catch (error) {
            refused = error
            throw error
          }
        }
        // Named and recorded in this turn, with nothing in between that yields: a Delete after it ends this id and tells the host, and the channel refuses a call that still carries it.
        try {
          siteId = options.siteIdFor?.(parties, hostIdOf(principal, route))
        } catch (error) {
          refused = error
          throw error
        }
        // The host that answers is known: a stamp this call hands is recorded for it, and for no other host, before the integration can see it. Both records start in this turn, so the stamp named above is recorded
        // before anything yields, and a refusal of either has sent nothing.
        await recorded(async () => {
          await Promise.all([
            (async () => { await context.hostAsked?.(route, channel) })(),
            (async () => { if (partition !== undefined) await handedSpace(options, principal, parties, partition, space, route) })()
          ])
        })
        throwIfMoved()
        const value = await channel.call({ code, fn, args, depth: context.depth, deadlineAt: context.deadlineAt, signal: ends === undefined ? context.signal : AbortSignal.any([context.signal, left.signal]), serves, ...(context.proof === undefined ? {} : { proof: context.proof }), ...(context.row === undefined ? {} : { row: context.row }), ...(context.passedOver === undefined ? {} : { passedOver: context.passedOver }), ...(partition === undefined ? {} : { partition }), ...(siteId === undefined ? {} : { siteId }), ...(parties.progress === undefined ? {} : { progress: parties.progress }), ...(context.lane === undefined ? {} : { lane: context.lane }), proven: (block) => { context.prove?.(block) } })
        // A function that streams is answered with the channel's stream, which the router reads and checks item by item; one plain value is no stream.
        const checker = checkerOf(options.registry, code, fn)
        if (checker !== null) {
          if (!isStream(value)) {
            options.strike(principal, `${fn} answered one value, and the standard defines a stream`)
            throw unavailable('the answer was not a stream')
          }
          const checked = collapsedStream(value, () => collapsed(options.registry, code, fn), (step) => {
            if (siteId !== undefined && holdsText(step, siteId)) {
              options.strike(principal, `${fn} streamed the id of the site it served`)
              return true
            }
            if (!stepBroken(checker, step)) return false
            options.strike(principal, `${fn} streamed something that is not the shape the standard defines, or past the bytes a stream may carry`)
            return true
          })
          handedOver = true
          return ends === undefined ? checked : holdingUntilOver(checked, ends)
        }
        // The id is the integration's alone: an answer that holds it exactly is refused and struck, whoever asked, since the asker may be the site.
        if (siteId !== undefined && holdsText(value, siteId)) {
          options.strike(principal, `${fn} answered with the id of the site it served`)
          throw unavailable('the answer held what is the integration\'s alone')
        }
        // The router would throw `invalid` outside its walk for an answer that breaks a rule the shape cannot state, and end the walk with it.
        if (!options.registry.checkResult(code, fn, value).ok || answerRuleBroken(code, fn, value)) {
          options.strike(principal, `${fn} answered something that is not the shape the standard defines`)
          noteWrongForm(code, fn)
          throw unavailable('the answer did not have the shape the standard defines')
        }
        return value
      } catch (error) {
        // Nothing has left yet when the stamp cannot be named again, so it is refused as it is before the host is started.
        if (refused !== undefined && error === refused) throw error
        // The words the integration gave reach the asker under its name, bounded as a report's words are, for a call it declined, a limit it keeps and any other failure, a function that writes included.
        const given = reportedWords(error)
        const holdsId = siteId !== undefined && given !== undefined && given.includes(siteId)
        if (holdsId) options.strike(principal, `${fn} failed in words that hold the id of the site it served`)
        const saying = sayingOf(options.name, holdsId ? undefined : given)
        if (isDeclined(error)) throw keepingAnswer(error, declinedCall(saying))
        if (isLimited(error)) throw keepingAnswer(error, limitedCall(saying))
        // A function that streams its result ends as its other failures do, whatever it threw before its first item: only a call that returns one value is told as the integration said.
        if (isUnsentWrite(error) && checkerOf(options.registry, code, fn) === null) throw keepingAnswer(error, unsentCall(writes(options.registry, code, fn), saying))
        // The document gave no such function (it left the group out): nothing was sent, so the next provider is handed the call, a write included.
        if (wasUnsent(error)) throw unavailable('the integration does not answer this function')
        throw keepingAnswer(error, collapsed(options.registry, code, fn, saying))
      } finally {
        if (!handedOver) ends?.()
      }
    }
  }
}
