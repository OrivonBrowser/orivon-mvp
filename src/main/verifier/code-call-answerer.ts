// Answers the verifier host's calls to an Ethereum node it cannot reach itself: the host walks the person's order, and for a node
// that is not the light client it asks main, which makes the call through the standards as the verifier. The host also runs the
// parsers that read a node's answers, so it is treated as one that may lie: it can name only a node main gave it a handle for, only the
// read-only code, only a party that is a load, and at most `MAX_OPEN_CODE_CALLS` calls at a time. A node it names is the only one asked.

import { CODE_CALL_FAILURES, ETH_READONLY_CODE } from '../../protocols/verifier-host/protocol.js'
import type { CodeCallFailure, FromHost, ToHost } from '../../protocols/verifier-host/protocol.js'
import { ETH_NET_PROVIDER_ID } from '../standards/builtin-providers/eth-net.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { isOnBehalfOfLoad } from './host-messages.js'

export type CodeCall = Omit<Extract<FromHost, { type: 'code-call' }>, 'type'>
type CodeReply = Extract<ToHost, { type: 'code-reply' }>

/** The most calls the host may have waiting at once. */
export const MAX_OPEN_CODE_CALLS = 64

const FORWARDED: ReadonlySet<string> = new Set<string>(CODE_CALL_FAILURES)

export interface CodeCallDeps {
  /** The standards' router; undefined until the standards exist. */
  readonly router: () => Pick<StandardRouter, 'callInternal'> | undefined
  /** The provider behind a handle, from the list main last sent the host. */
  readonly providerOf: (handle: string) => string | undefined
  readonly reply: (message: CodeReply) => void
}

export interface CodeCallAnswerer {
  answer: (call: CodeCall) => void
  /** The host no longer waits for call `id`: it is stopped and nothing is sent. */
  cancel: (id: number) => void
  /** The host process is gone: every call is stopped and no reply is sent. */
  hostGone: () => void
}

function failureOf (error: unknown): CodeCallFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && FORWARDED.has(code) ? code as CodeCallFailure : 'unavailable'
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
      if (call.code !== ETH_READONLY_CODE || !isOnBehalfOfLoad(call.onBehalfOf)) return refuse(id, 'denied')
      if (open.size >= MAX_OPEN_CODE_CALLS) return refuse(id, 'limit')
      const provider = deps.providerOf(call.provider)
      // The light client answers inside the host wherever it sits in the order; a call that names it is not one main made a handle for.
      if (provider === undefined || provider === ETH_NET_PROVIDER_ID) return refuse(id, 'invalid')
      const router = deps.router()
      if (router === undefined) return refuse(id, 'unavailable')
      const controller = new AbortController()
      let late = false
      const timer = setTimeout(() => { late = true; controller.abort() }, call.deadlineMs)
      timer.unref()
      const held: OpenCall = { controller, timer }
      open.set(id, held)
      const finish = (reply: CodeReply): void => {
        if (open.get(id) !== held) return
        clearTimeout(timer)
        open.delete(id)
        deps.reply(reply)
      }
      router.callInternal('internal:verifier', call.code, call.fn, call.args, { onBehalfOf: call.onBehalfOf, provider, signal: controller.signal }).then(
        (value) => { finish({ type: 'code-reply', id, ok: true, value }) },
        (error: unknown) => { finish({ type: 'code-reply', id, ok: false, code: late ? 'timeout' : failureOf(error) }) }
      )
    },
    cancel: stop,
    hostGone () {
      for (const id of [...open.keys()]) stop(id)
    }
  }
}
