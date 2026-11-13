// Answers the verifier host's calls to the active row of an address scheme. The host is the party being served and the integration the party being
// asked, so this is where each call is held to what the person has on: the row must be the active, unrevoked `protocol` row of that scheme in this
// registry, and a mount id belongs to the provider, host generation, scheme and profile space it was minted for (the row chooses the id, and a row
// that hands one id to two sites must not let one site's read reach the other's mount). Every row is asked this way, whatever it is.

import type { Principal } from '../../broker/policy/principal.js'
import { GATHER_FAILURES, PROTOCOL_CODE } from '../../protocols/verifier-host/protocol.js'
import type { CallProgressMessage, FromHost, GatherFailure, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { InternalCallOptions } from '../standards/standard-router.js'

/** The most mounts remembered at once, as for a source that runs as a page: a row that mints more without the host ever reading them is not read from afterwards. */
export const MAX_BOUND_PROTOCOL_MOUNTS = 2048

type Message = Extract<FromHost, { type: 'protocol-call' }>
export type ProtocolAnswer = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: GatherFailure }
export type ProtocolReply = Extract<ToHost, { type: 'protocol-reply' }>

export interface ProtocolAnswererDeps {
  /** The standards' internal door (`StandardRouter.callInternal`). */
  readonly call: (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions) => Promise<unknown>
  /**
   * The provider of the row `handle` stands for, while that row is the active, unrevoked `protocol` row of `scheme` in the registry of this process, or the
   * integration of the live scope `scope` names when `handle` is that scope's; undefined for any other.
   */
  readonly providerOf: (handle: string, scheme: string, scope: string | undefined) => string | undefined
}

export interface ProtocolAnswerer {
  /** `generation` counts the hosts started: a mount of an earlier host is not read by a later one. `line` tells the host what the row says of the call, while it is open, when the host asked for it. */
  answer: (message: Message, generation: number, line?: (message: CallProgressMessage) => void) => Promise<ProtocolAnswer>
  /** The host no longer waits for the call `id`. */
  cancel: (id: number) => void
  /** The host is gone: its calls are stopped and its mounts forgotten. */
  forget: () => void
}

interface Bound {
  readonly generation: number
  readonly partition: string
  readonly scheme: string
  /** The scope the mount was made for: a read of it is answered for that scope alone, so a mount a scope made is never read once its token is another's. */
  readonly scope: string | undefined
}

const codeOf = (error: unknown): GatherFailure => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return GATHER_FAILURES.find((known) => known === code) ?? 'unavailable'
}

export function createProtocolAnswerer ({ call, providerOf }: ProtocolAnswererDeps): ProtocolAnswerer {
  const open = new Map<number, AbortController>()
  const bound = new Map<string, Bound>()

  const bind = (key: string, value: Bound): boolean => {
    const held = bound.get(key)
    // The same id for a second mount in the same space is the row's business; in another space it would let one read reach the other's files.
    if (held !== undefined && held.generation === value.generation) {
      if (held.partition !== value.partition || held.scheme !== value.scheme) return false
      // Another scope of the row's own space: the one the id was made for has ended, and a read under its token is refused before it gets here.
      if (held.scope !== value.scope) bound.set(key, value)
      return true
    }
    if (held === undefined && bound.size >= MAX_BOUND_PROTOCOL_MOUNTS) bound.delete(bound.keys().next().value as string)
    bound.set(key, value)
    return true
  }

  return {
    async answer (message, generation, line) {
      const provider = providerOf(message.row, message.scheme, message.scope)
      if (provider === undefined) return { ok: false, code: 'denied' }
      const { call: asked, scheme } = message
      let args: readonly unknown[]
      if (asked.fn === 'canonical') {
        args = [scheme, asked.name]
      } else if (asked.fn === 'mount') {
        if (asked.partition !== message.partition) return { ok: false, code: 'denied' }
        args = [scheme, asked.name, asked.partition]
      } else {
        const held = bound.get(`${provider}\n${asked.mountId}`)
        if (held === undefined || held.generation !== generation || held.partition !== message.partition || held.scheme !== scheme || held.scope !== message.scope) return { ok: false, code: 'denied' }
        args = [asked.mountId, asked.path, asked.query, asked.offset, asked.length]
      }
      const controller = new AbortController()
      open.set(message.id, controller)
      // Only while the call is open: a line that comes after the reply, or after the host stopped waiting, is not told.
      const progress = message.progress === true && line !== undefined
        ? (detail: string, fraction?: number): void => { if (open.get(message.id) === controller) line({ type: 'call-progress', kind: 'protocol', id: message.id, detail, ...(fraction === undefined ? {} : { fraction }) }) }
        : undefined
      try {
        const value = await call('internal:verifier', PROTOCOL_CODE, asked.fn, args, { onBehalfOf: message.onBehalfOf, provider, signal: controller.signal, ...(progress === undefined ? {} : { progress }) })
        if (asked.fn === 'mount') {
          const mountId = typeof value === 'object' && value !== null ? (value as { mountId?: unknown }).mountId : undefined
          // A mount that answers with a problem minted no id, so there is nothing to bind.
          if (mountId !== undefined && mountId !== null && (typeof mountId !== 'string' || !bind(`${provider}\n${mountId}`, { generation, partition: message.partition, scheme, scope: message.scope }))) return { ok: false, code: 'invalid' }
        }
        return { ok: true, value }
      } catch (error) {
        return { ok: false, code: codeOf(error) }
      } finally {
        open.delete(message.id)
      }
    },
    cancel (id) {
      open.get(id)?.abort()
    },
    forget () {
      for (const controller of open.values()) controller.abort()
      open.clear()
      bound.clear()
    }
  }
}
