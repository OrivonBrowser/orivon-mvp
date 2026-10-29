// Answers the verifier host's calls to an installed name resolver it cannot reach itself: the host walks the resolvers of a name's namespace,
// and for each asks main, which makes the call through the standards as the verifier. The host also runs the parsers that read a resolver's
// answers, so it is treated as one that may lie: it can name only a resolver main gave it a handle for, only a name of that resolver's own
// namespace, only the code `NAMES_0_1.resolve`, only a party that is a load of that very name, and at most `MAX_OPEN_NAMES_CALLS` calls
// at a time. The resolver it names is the only one asked: the router never walks on to the built-in resolver of a `.eth` name, which
// would ask this host for the same name again.

import { MAX_NAMES_CALL_MS, NAMES_CALL_FAILURES } from '../../protocols/verifier-host/protocol.js'
import type { FromHost, NamesCallFailure, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { StandardRouter } from '../standards/standard-router.js'

export type NamesCall = Omit<Extract<FromHost, { type: 'names-call' }>, 'type'>
type NamesReply = Extract<ToHost, { type: 'names-reply' }>

/** The most calls the host may have waiting at once. */
export const MAX_OPEN_NAMES_CALLS = 64

/** The provider a handle stands for, and the namespace it was made for. */
export interface NamesRoute {
  readonly provider: string
  readonly namespace: string
}

const FORWARDED: ReadonlySet<string> = new Set<string>(NAMES_CALL_FAILURES)

export interface NamesCallDeps {
  /** The standards' router; undefined until the standards exist. */
  readonly router: () => Pick<StandardRouter, 'callInternal'> | undefined
  readonly routeOf: (handle: string) => NamesRoute | undefined
  readonly reply: (message: NamesReply) => void
}

export interface NamesCallAnswerer {
  answer: (call: NamesCall) => void
  /** The host no longer waits for call `id`: it is stopped and nothing is sent. */
  cancel: (id: number) => void
  /** The host process is gone: every call is stopped and no reply is sent. */
  hostGone: () => void
}

function failureOf (error: unknown): NamesCallFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && FORWARDED.has(code) ? code as NamesCallFailure : 'unavailable'
}

interface OpenCall { readonly controller: AbortController, readonly timer: ReturnType<typeof setTimeout> }

export function createNamesCallAnswerer (deps: NamesCallDeps): NamesCallAnswerer {
  const open = new Map<number, OpenCall>()
  const refuse = (id: number, code: NamesCallFailure): void => { deps.reply({ type: 'names-reply', id, ok: false, code }) }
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
      if (call.onBehalfOf !== `load of ${call.name}` || call.deadlineMs > MAX_NAMES_CALL_MS) return refuse(id, 'denied')
      if (open.size >= MAX_OPEN_NAMES_CALLS) return refuse(id, 'limit')
      const route = deps.routeOf(call.provider)
      if (route === undefined || !call.name.endsWith(route.namespace) || call.name.length === route.namespace.length) return refuse(id, 'invalid')
      const router = deps.router()
      if (router === undefined) return refuse(id, 'unavailable')
      const controller = new AbortController()
      let late = false
      const timer = setTimeout(() => { late = true; controller.abort() }, call.deadlineMs)
      timer.unref()
      const held: OpenCall = { controller, timer }
      open.set(id, held)
      const finish = (reply: NamesReply): void => {
        if (open.get(id) !== held) return
        clearTimeout(timer)
        open.delete(id)
        deps.reply(reply)
      }
      router.callInternal('internal:verifier', 'NAMES_0_1', 'resolve', [call.name], { onBehalfOf: call.onBehalfOf, provider: route.provider, signal: controller.signal }).then(
        (value) => { finish({ type: 'names-reply', id, ok: true, value }) },
        (error: unknown) => { finish({ type: 'names-reply', id, ok: false, code: late ? 'timeout' : failureOf(error) }) }
      )
    },
    cancel: stop,
    hostGone () {
      for (const id of [...open.keys()]) stop(id)
    }
  }
}
