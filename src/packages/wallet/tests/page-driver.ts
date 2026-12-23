// The browser's side of `page` of `CRYPTO_RULES_0_2`, as the specs run it: it calls a Crypto's `page`, does the step it answers, calls again, and ends with what the page reads.
// It holds what the browser holds of one: at most 64 steps a request, a `call`, an `ask` or a `revoke` only for the coin and the codes its door names, one question at a time for a tab and a site, and no step
// once the page left or gave up. A test hands it the page's tools (`CompatTools`): the grants, the question, the calls.
import { isOrivonErrorLike } from '../../../broker/errors.js'
import type { CompatReply } from '../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import type { IntegrationCallContext, PageDoor } from '../../../contracts/index.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { MAX_PAGE_TEXT } from '../integration/page-steps.js'
import type { KeyAsk, PageStep, Row } from '../integration/page-steps.js'

export const MAX_STEPS = 64

/** Every row of the coin and of the codes the Ethereum door names. */
export const ETH_ROWS: readonly Row[] = [['ETH_0_1', 'addresses'], ['ETH_0_1', 'sign'], ['ETH_0_1', 'series'], ['ETH_NET_0_1_READONLY', 'read'], ['ETH_NET_0_1', 'read'], ['ETH_NET_0_1', 'broadcast']]

export type Page = (context: IntegrationCallContext, coin: unknown, door: unknown, event: unknown, state: unknown) => Promise<PageStep>

export interface DriverDeps {
  readonly page: Page
  readonly coin: string
  readonly door: PageDoor
  /** Every row of the coin and of the codes the door names: what `holds` is read for. */
  readonly rows: readonly Row[]
  /** The answer to a `keys` step. */
  readonly keys?: (asks: readonly KeyAsk[], tools: CompatTools) => Promise<unknown> | unknown
  /** The answer to a `pay` step: the receipt, or a thrown Orivon error. */
  readonly pay?: (order: unknown, origin: string, tools: CompatTools) => Promise<unknown>
  /** What the browser is told the page was last told, from the `state` of an ending step. */
  readonly told?: (tab: unknown, origin: string, told: Record<string, unknown>) => void
  /** What else a question names, beside its rows. */
  readonly named?: (also: PageStep['also']) => void
  /** A row was taken back on the page's own request. */
  readonly revoked?: (origin: string) => void
}

export interface DoorRequest { readonly method: string, readonly params?: unknown }

const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: async () => null } as unknown as IntegrationCallContext

/** What a page's call becomes: a door of one `request` function takes it apart as its own library calls it. */
function argsOf (door: PageDoor, request: DoorRequest): { method: string, args: readonly unknown[] } {
  const { method, params } = request
  if (door.name === 'ethereum') return { method: 'request', args: [params === undefined ? { method } : { method, params }] }
  if (door.name === 'OrivonProviders.BitcoinProvider') return { method: 'request', args: params === undefined ? [method] : [method, params] }
  return { method, args: params === undefined ? [] : (params as readonly unknown[]).map((value) => value ?? null) }
}

const event = (value: Record<string, unknown>): string => {
  const written = encodePlain(value, MAX_PAGE_TEXT)
  if (written === null) throw new Error('the event is not plain data')
  return written
}

const failedEvent = (error: unknown): string => event(isOrivonErrorLike(error) ? { kind: 'failed', code: error.code, words: error.message } : { kind: 'failed', code: 'internal' })
/** A `done` value with what plain data cannot hold left out, as the browser writes it. */
const doneEvent = (value: unknown): string => event(value === undefined ? { kind: 'done' } : { kind: 'done', value })

/** Resolves when `open` settles or `signal` aborts, whichever is first. */
function untilSettledOrAborted (open: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const stop = (): void => {
      signal.removeEventListener('abort', stop)
      resolve()
    }
    signal.addEventListener('abort', stop, { once: true })
    open.then(stop, stop)
  })
}

export interface Driven {
  readonly reply: CompatReply
  /** How many times `page` was called. */
  readonly calls: number
}

/** One question at a time for a tab and a site, and one stand-in for the browser over a Crypto's `page`. */
export function createDoorDriver (deps: DriverDeps) {
  const asking = new Map<unknown, Map<string, Promise<void>>>()
  const declared: ReadonlySet<string> = new Set([deps.coin, ...deps.door.codes ?? []])

  const keyOf = (tools: CompatTools): unknown => tools.caller.document ?? tools.caller.id
  const heldRows = (tools: CompatTools): Row[] => deps.rows.filter(([code, group]) => tools.holds(code, group))

  async function ask (origin: string, tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const missing = (): Row[] => rows.filter(([code, group]) => !tools.holds(code, group))
    const tab = keyOf(tools)
    const openFor = (): Promise<void> | undefined => tab === undefined ? undefined : asking.get(tab)?.get(origin)
    let open = openFor()
    while (open !== undefined && missing().length > 0) {
      await untilSettledOrAborted(open, tools.abandoned)
      if (tools.abandoned.aborted) return
      open = openFor()
    }
    const lacking = missing()
    if (lacking.length === 0) return
    const started = tools.ask([...new Set(lacking.map(([code]) => code))], [...new Set(lacking.map(([, group]) => group))])
    if (tab !== undefined) {
      const byOrigin = asking.get(tab) ?? new Map<string, Promise<void>>()
      asking.set(tab, byOrigin)
      const settled = started.then(() => {}, () => {})
      byOrigin.set(origin, settled)
      void settled.then(() => {
        if (byOrigin.get(origin) === settled) byOrigin.delete(origin)
        if (byOrigin.size === 0 && asking.get(tab) === byOrigin) asking.delete(tab)
      })
    }
    await started
  }

  /** The event that answers one step, or a throw for a step the browser does not do. */
  async function perform (origin: string, tools: CompatTools, step: PageStep): Promise<string> {
    try {
      switch (step.do) {
        case 'ask': {
          const rows = (JSON.parse(step.rows ?? '[]') as Array<{ code: string, group: string }>).map(({ code, group }): Row => [code, group])
          if (rows.some(([code]) => !declared.has(code))) return event({ kind: 'failed', code: 'denied' })
          if (step.also !== undefined) deps.named?.(step.also)
          await ask(origin, tools, rows)
          return doneEvent(heldRows(tools))
        }
        case 'call': {
          const target = JSON.parse(step.target ?? '{}') as { code: string, fn: string, args: string }
          if (!declared.has(target.code)) return event({ kind: 'failed', code: 'denied' })
          return doneEvent(await tools.call(target.code, target.fn, decodePlain(target.args, MAX_PAGE_TEXT) as readonly unknown[]))
        }
        case 'revoke': {
          const rows = JSON.parse(step.rows ?? '[]') as Array<{ code: string, group: string }>
          const took = rows.filter(({ code }) => declared.has(code)).map(({ code, group }) => tools.revoke(code, group)).some(Boolean)
          if (took) deps.revoked?.(origin)
          return doneEvent(took)
        }
        case 'keys': return doneEvent(await deps.keys?.(step.keys ?? [], tools) ?? [])
        case 'pay': return doneEvent(await deps.pay?.(decodePlain(step.value, MAX_PAGE_TEXT), origin, tools))
        default: throw new Error(`no step ${step.do}`)
      }
    } catch (error) {
      return failedEvent(error)
    }
  }

  async function drive (origin: string, request: DoorRequest, tools: CompatTools): Promise<Driven> {
    const { method, args } = argsOf(deps.door, request)
    const left = (): boolean => tools.abandoned.aborted || !tools.caller.stillOn(origin)
    const declined: CompatReply = { ok: false, ...deps.door.declined }
    let calls = 0
    let given = event({ kind: 'request', method, args, origin, holds: heldRows(tools) })
    let state: string | null = null
    for (;;) {
      if (left()) return { reply: declined, calls }
      if (calls === MAX_STEPS) return { reply: { ok: false, code: -32603, message: 'Internal error' }, calls }
      calls += 1
      const step: PageStep = await deps.page(context, deps.coin, deps.door.name, given, state)
      if (step.do === 'answer') {
        if (step.state !== undefined && !left()) deps.told?.(tools.caller.id, origin, decodePlain(step.state, MAX_PAGE_TEXT) as Record<string, unknown>)
        return { reply: { ok: true, result: step.value === undefined ? undefined : decodePlain(step.value, MAX_PAGE_TEXT) }, calls }
      }
      if (step.do === 'fail') {
        const error = JSON.parse(step.error ?? '{}') as { code: number, message: string, data?: string }
        return { reply: { ok: false, code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) }, calls }
      }
      if (left()) return { reply: declined, calls }
      given = await perform(origin, tools, step)
      state = step.state ?? null
    }
  }

  const handle = async (origin: string, request: DoorRequest, tools: CompatTools): Promise<CompatReply> => (await drive(origin, request, tools)).reply

  /** A `watch` or a `tick` of one page: the events owed, what it is told next, or null when the step failed and the browser would try again. */
  async function watch (origin: string, told: unknown, tools: CompatTools, kind: 'watch' | 'tick' = 'watch'): Promise<{ events: readonly unknown[], told: unknown } | null> {
    let given = event(kind === 'watch' ? { kind, told } : { kind })
    let state: string | null = null
    for (let calls = 0; calls < MAX_STEPS; calls += 1) {
      const step: PageStep = await deps.page(context, deps.coin, deps.door.name, given, state)
      if (step.do === 'events') return { events: decodePlain(step.value, MAX_PAGE_TEXT) as readonly unknown[], told: step.state === undefined ? told : decodePlain(step.state, MAX_PAGE_TEXT) }
      if (step.do === 'fail') return null
      given = await perform(origin, tools, step)
      state = step.state ?? null
    }
    return null
  }

  return { handle, drive, watch }
}
