// Answers the verifier host's calls to a provider it cannot reach itself: it walks the installed name resolvers of a name's namespace, and asks main for each.
// Main makes the call through the standards as the verifier. The host also runs the parsers that read an answer, so it is treated as one
// that may lie: it can name only a resolver main gave it a handle for, only `resolve` of the names code main listed the resolver's row under, only a party that is a load of that very name,
// a name only of the namespace of the resolver it names (a name of a domain no group covers, for the row of `*`), and at most `MAX_OPEN_CODE_CALLS` calls at a time. The provider it names is the
// only one asked: the router never walks on to another, the built-in resolver of a `.eth` name included, which would ask this host for the same name again.
// A call may say it is in the page lane: it then takes one of the places the others may not, and the router still counts the lane apart, so a host that says it of every call
// gains no more than the router gives the lane. A call to a name resolver is told which providers the resolver's own reads with proof went through (`readThrough`), and the reply names
// them by handle, so the page the name serves is held to what they are rated at; the host learns no provider's id from it.

import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { LOCAL_NETWORK_TOP_LEVELS } from '../../protocols/reserved-names.js'
import { spellHost } from '../../protocols/verifier-host/host-spelling.js'
import { CODE_CALL_FAILURES, MAX_NAMES_CALL_MS, MAX_PROVIDER_HANDLES, NAMES_CODES, NAMES_RESOLVE_FN, UNNAMED_READER } from '../../protocols/verifier-host/protocol.js'
import type { CallProgressMessage, CodeCallFailure, FromHost, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { NamesRoute } from './name-resolvers.js'

export type CodeCall = Omit<Extract<FromHost, { type: 'code-call' }>, 'type'>
type CodeReply = Extract<ToHost, { type: 'code-reply' }>

/** The most calls the host may have waiting at once. */
export const MAX_OPEN_CODE_CALLS = 64
/**
 * Of `MAX_OPEN_CODE_CALLS`, the places only a call in the page lane may take: the lookups a page's own files cause stop at the rest, so they cannot leave
 * the load of a page the person opened without a place. Provisional: it follows `PAGE_LANE_IN_FLIGHT` of the router, and a measured count of the
 * calls open during a busy page load would settle it.
 */
export const PAGE_LANE_OPEN_ROOM = 8

const FORWARDED: ReadonlySet<string> = new Set<string>(CODE_CALL_FAILURES)

export interface CodeCallDeps {
  /** The standards' router; undefined until the standards exist. */
  readonly router: () => Pick<StandardRouter, 'callInternal'> | undefined
  /** The installed name resolver's provider and namespace behind a handle, from the list main last sent the host. */
  readonly resolverOf: (handle: string) => NamesRoute | undefined
  /** The handle the host knows a provider by, the same for a provider main no longer holds (the evidence reads that as a provider nobody rated). */
  readonly handleOf: (provider: string) => string
  /** Whether a namespace has a group of its own in the list main last sent the host. */
  readonly hasGroup: (namespace: string) => boolean
  readonly reply: (message: CodeReply) => void
  /** Told, before a reply to a call to a name resolver is sent, the name the call asked about, the handle of the row that was asked and the handles the reply names (`provedBy`, none when it names none): what main said, which the host's later word of the row and of its readers is held to (`reader-claims.ts`). */
  readonly replied?: (name: string, row: string, handles: readonly string[]) => void
  /** Tells the host a line the provider of a call said of what it is doing, for a call the host asked the lines of. */
  readonly line?: (message: CallProgressMessage) => void
}

export interface CodeCallAnswerer {
  answer: (call: CodeCall) => void
  /** The host no longer waits for call `id`: it is stopped and nothing is sent. */
  cancel: (id: number) => void
  /** The host process is gone: every call is stopped and no reply is sent. */
  hostGone: () => void
}

/** The name a call to an installed resolver asks about, when the call is no more than that: `resolve` of one name of a names code, for the load of that name, within the longest a resolver may be waited on. */
function nameAsked (call: CodeCall): string | undefined {
  const [name, ...more] = call.args
  const fair = call.fn === NAMES_RESOLVE_FN && more.length === 0 && typeof name === 'string' && call.onBehalfOf === `load of ${String(name)}` && call.deadlineMs <= MAX_NAMES_CALL_MS
  return fair ? name as string : undefined
}

/** The reply to a call to a name resolver: its value, and the handles of the providers its own reads went through (`readers`) when it made any. */
function replyTo (id: number, answer: unknown, readers: readonly string[]): CodeReply {
  return { type: 'code-reply', id, ok: true, value: answer, ...(readers.length === 0 ? {} : { provedBy: readers }) }
}

function failureOf (error: unknown): CodeCallFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && FORWARDED.has(code) ? code as CodeCallFailure : 'unavailable'
}

/** Whether `code` is one of the names codes a row may be asked over. */
const isNamesCode = (code: string): boolean => (NAMES_CODES as readonly string[]).includes(code)

/**
 * The resolver's provider when the call asks it over the code its row was listed under, for a name of its own namespace (and not the namespace itself) or, for the
 * row of `*`, a name of a domain no group of its own covers: never one the protocols serve under `.orivon`, an address, nor a name of a domain that has a group.
 */
function providerOfResolver (route: NamesRoute | undefined, name: string, code: string, hasGroup: (namespace: string) => boolean): string | undefined {
  if (route === undefined || route.code !== code) return undefined
  if (route.namespace === '*') {
    const spelled = spellHost(name)
    return spelled.kind === 'name' && spelled.namespace !== `.${ADDRESS_SUFFIX}` && !LOCAL_NETWORK_TOP_LEVELS.has(spelled.namespace.slice(1)) && !hasGroup(spelled.namespace) ? route.provider : undefined
  }
  return name.endsWith(route.namespace) && name.length > route.namespace.length ? route.provider : undefined
}

interface OpenCall { readonly controller: AbortController, readonly timer: ReturnType<typeof setTimeout> }

export function createCodeCallAnswerer (deps: CodeCallDeps): CodeCallAnswerer {
  const open = new Map<number, OpenCall>()
  const refuse = (id: number, code: CodeCallFailure): void => { deps.reply({ type: 'code-reply', id, ok: false, code }) }
  const stop = (id: number): void => {
    const held = open.get(id)
    if (held === undefined) return
    clearTimeout(held.timer)
    held.controller.abort()
    open.delete(id)
  }

  return {
    answer (call) {
      const { id } = call
      // The id of a call still open is the host's to keep unique: answering a second under it would settle the first.
      if (open.has(id)) return
      const name = isNamesCode(call.code) ? nameAsked(call) : undefined
      if (name === undefined) return refuse(id, 'denied')
      if (open.size >= (call.lane === 'page' ? MAX_OPEN_CODE_CALLS : MAX_OPEN_CODE_CALLS - PAGE_LANE_OPEN_ROOM)) return refuse(id, 'limit')
      const provider = providerOfResolver(deps.resolverOf(call.provider), name, call.code, deps.hasGroup)
      if (provider === undefined) return refuse(id, 'invalid')
      const router = deps.router()
      if (router === undefined) return refuse(id, 'unavailable')
      const controller = new AbortController()
      let late = false
      const timer = setTimeout(() => { late = true; controller.abort() }, call.deadlineMs)
      timer.unref()
      const held: OpenCall = { controller, timer }
      open.set(id, held)
      // Only while the call is open: a line that comes after the reply, or after the host stopped waiting, is not told.
      const progress = call.progress === true && deps.line !== undefined
        ? (detail: string, fraction?: number): void => { if (open.get(id) === held) deps.line?.({ type: 'call-progress', kind: 'code', id, detail, ...(fraction === undefined ? {} : { fraction }) }) }
        : undefined
      // Of a resolver's call: the providers the reads it made with proof were answered through, as many as a reply may name, the rest as the one nobody can name.
      const read = new Set<string>()
      let past = false
      const readThrough = (provider: string): void => {
        if (open.get(id) !== held || read.has(provider)) return
        if (read.size < MAX_PROVIDER_HANDLES - 1) read.add(provider)
        else past = true
      }
      const readers = (): readonly string[] => [...new Set([...read].map(deps.handleOf)), ...(past ? [UNNAMED_READER] : [])]
      const finish = (reply: CodeReply): void => {
        if (open.get(id) !== held) return
        clearTimeout(timer)
        open.delete(id)
        if (reply.ok) deps.replied?.(name, call.provider, reply.provedBy ?? [])
        deps.reply(reply)
      }
      router.callInternal('internal:verifier', call.code, call.fn, call.args, { onBehalfOf: call.onBehalfOf, provider, signal: controller.signal, readThrough, ...(progress === undefined ? {} : { progress }), ...(call.lane === undefined ? {} : { lane: call.lane }), ...(call.background === true ? { background: true as const } : {}), ...(call.route === undefined ? {} : { tunnel: call.route }) }).then(
        (answer) => { finish(replyTo(id, answer, readers())) },
        (error: unknown) => { finish({ type: 'code-reply', id, ok: false, code: late ? 'timeout' : failureOf(error) }) }
      )
    },
    cancel: stop,
    hostGone () {
      for (const id of [...open.keys()]) stop(id)
    }
  }
}
