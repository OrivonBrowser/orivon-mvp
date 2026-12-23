// The page doors in main: a call of a `window` name an integration declared, answered by the Crypto's `page` one step at a time (`./page-door-run.ts`), and the notice a window
// shows in place of a question when no Account or no Crypto can answer it. The Crypto reads the method and its parameters; the browser keeps the origin, the grant, the question,
// the sheet and the click, and holds no method name of its own beyond what the door's `asks` lists. It never calls as an internal party. A page whose site holds nothing of the coin is answered by
// the browser from the door's own data (`./page-door-quiet.ts`); a request of `asks` still reaches the Crypto, and what it says reaches the page only once the person allowed something or paid.
import type { CompatTools, DoorHost } from '../../broker/transport/control-ctx.js'
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import type { DoorRequest } from '../../broker/transport/door-validation.js'
import type { CryptoIntegration, PageDoor, QuietRead, StandardCode } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { decodePlain, encodeCall } from '../../wallet/plain-wire.js'
import { pageKeyOf } from './compat-page.js'
import type { DoorAlso } from './page-door-also.js'
import type { DoorEvents } from './page-door-events.js'
import { quietAnswer, quietWatch, withheld } from './page-door-quiet.js'
import { MAX_TEXT, runDoor } from './page-door-run.js'
import type { DoorOutcome, DoorStepEnv, Row } from './page-door-run.js'
import { holderOf } from './page-doors.js'
import type { HeldDoor } from './page-doors.js'
import type { TakenClick } from './send-door.js'
import { siteNonces } from './site-nonces.js'
import type { SiteNonces } from './site-nonces.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

/** The group of a coin's accounts that says a site may see its addresses. */
const ADDRESSES = 'addresses'

export interface PageDoorDeps {
  readonly doors: () => readonly HeldDoor[]
  /** The registry's rows as the wallet reads them. */
  readonly entries: () => readonly IntegrationEntry[]
  /** One call of `page` of the Crypto behind `principal`. */
  readonly page: (principal: string, args: readonly unknown[]) => Promise<unknown>
  readonly strike: (principal: string, reason: string) => void
  /** Whether an Account answers for `code` in this window now. */
  readonly provided: (code: StandardCode, origin: string) => boolean
  /** Resolves when the Accounts that are on have been read for the first time, so one still starting is not taken for none. */
  readonly settled?: () => Promise<void>
  readonly groupsOf: (code: string) => readonly string[]
  /** Whether a function of a code is a read: of a group that gives a site addresses or reads, and nothing an Account does. */
  readonly reads: (code: StandardCode, fn: string) => boolean
  /** The number a chain says, read for no site; rejects when no node said it, or when the read is none a door may name. */
  readonly quietRead: (read: QuietRead) => Promise<number>
  readonly whyUnavailable: () => WalletUnavailable
  readonly notice: WalletNotice
  /** The keys a `keys` step names; `named` is whether they may be told at all (`./page-door-keys.ts`). */
  readonly keys: (origin: string, code: StandardCode, asks: ReadonlyArray<{ readonly scheme: string, readonly path: string }>, named: boolean, signal: AbortSignal) => Promise<PlainValue | undefined>
  /** Pays what a `pay` step orders through the payment sheet and answers its receipt; rejects as a payment does. Absent, a `pay` step ends `unavailable`. `click` is the press taken for the request (`click`). */
  readonly pay?: (origin: string, order: PlainValue, tools: CompatTools, by: { readonly name: string, readonly codes: readonly StandardCode[], readonly strike: (reason: string) => void }, click?: TakenClick) => Promise<PlainValue>
  /** Reads the person's press in the tab that asked; what it answers spends it, which only a payment does. Undefined while nothing pays. */
  readonly click?: (tools: CompatTools) => (() => TakenClick) | undefined
  /** The origin took a row of `code` back: the wallet keeps the mark that stops a Level 4 site connecting itself again. */
  readonly disconnected?: (origin: string, code: string, group: string) => void
  /** What else the question of an `ask` names, kept for the time of the question. */
  readonly also?: Pick<DoorAlso, 'note'>
  readonly events: DoorEvents
  /** The network the payments of a test build run on, told to the Crypto with each request; absent in every other build. */
  readonly testNetwork?: string
  readonly nonces?: Pick<SiteNonces, 'sent'>
}

/** The codes a payment ends with before the person confirmed it. */
const UNPAID: readonly unknown[] = ['denied', 'closed', 'revoked', 'limit', 'invalid', 'unavailable']

/** What a step of `door` may name: the coins of its declaration and the door's own `codes`. What the Crypto itself uses is no part of it: that is granted to the Crypto and not to the page. */
const codesOf = (declaration: CryptoIntegration, door: PageDoor): readonly StandardCode[] => [...declaration.codes, ...door.codes ?? []]

/** How many codes left out of a door's data are told of in one launch: a page chooses what it asks, not how much is written of it. */
const MAX_UNNAMED = 64
const PLAIN_CODE = /^[A-Z][A-Z0-9_]{0,95}$/

/** Says once for a door and a code that a step named what the door's data does not, for the log and the report: the request failed for its maker's slip, not for the person or the page. */
function createUnnamed (): (door: string, code: string) => void {
  const told = new Set<string>()
  return (door, code) => {
    const line = `${door}: ${PLAIN_CODE.test(code) ? code : 'a code that is none'}`
    if (told.has(line) || told.size >= MAX_UNNAMED) return
    told.add(line)
    console.warn(`[wallet] a request asked for a code its door does not name (${line})`)
    noteProblem({ area: 'wallet', summary: 'Something a site asked of your coin support was refused: its maker left out that it would need it.', code: 'door-code-unnamed', detail: line })
  }
}

/** The name `asks` lists for a call: the request inside `request`, as EIP-1193 and sats-connect spell it, else the function. */
export function requestName (method: string, args: readonly unknown[]): string {
  if (method !== 'request') return method
  const [first] = args
  if (typeof first === 'string') return first
  const named = typeof first === 'object' && first !== null ? (first as { method?: unknown }).method : undefined
  return typeof named === 'string' ? named : method
}

/** Resolves when `open` settles or `signal` aborts, whichever is first; never rejects. */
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

/** Keeps one promise per page and origin while it runs, so a second caller finds it. */
function perPage () {
  const open = new Map<unknown, Map<string, Promise<void>>>()
  return {
    find (tools: CompatTools, origin: string): Promise<void> | undefined {
      const tab = pageKeyOf(tools.caller)
      return tab === undefined ? undefined : open.get(tab)?.get(origin)
    },
    keep (tools: CompatTools, origin: string, started: Promise<void>): void {
      const tab = pageKeyOf(tools.caller)
      if (tab === undefined) return
      const byOrigin = open.get(tab) ?? new Map<string, Promise<void>>()
      open.set(tab, byOrigin)
      const settled = started.then(() => {}, () => {})
      byOrigin.set(origin, settled)
      void settled.then(() => { // orivon:floating-ok -- settled never rejects
        if (byOrigin.get(origin) === settled) byOrigin.delete(origin)
        if (byOrigin.size === 0 && open.get(tab) === byOrigin) open.delete(tab)
      })
    }
  }
}

export function createPageDoorHost (deps: PageDoorDeps): DoorHost {
  // One question, and one notice, at a time per page and origin: a call that needs what an open one asks waits for it, so a page cannot tell from the count or the timing of its
  // requests what is on screen.
  const asking = perPage()
  const noticing = perPage()
  const unnamed = createUnnamed()

  async function arrived (code: StandardCode, origin: string): Promise<boolean> {
    if (deps.provided(code, origin)) return true
    await deps.settled?.()
    return deps.provided(code, origin)
  }

  /** The notice in place of a question, ended and remembered as the question's Not now would be. */
  async function notice (origin: string, tools: CompatTools, code: StandardCode): Promise<void> {
    const groups = deps.groupsOf(code)
    if (tools.declined([code], groups)) return
    let open = noticing.find(tools, origin)
    if (open === undefined) {
      open = (async () => {
        let release: () => void
        try {
          release = tools.holdQuestion()
        } catch {
          // Another question of the page is open: declined, as the Crypto's own question is where one answers, and nothing is remembered.
          return
        }
        const ends = tools.noticeSignal()
        try {
          await deps.notice(deps.whyUnavailable(), origin, tools.caller, ends)
        } finally {
          release()
        }
        if (!ends.aborted) tools.decline([code], groups)
      })()
      noticing.keep(tools, origin, open)
    }
    await open
  }

  function envFor (origin: string, tools: CompatTools, held: HeldDoor, holder: NonNullable<ReturnType<typeof holderOf>>, named: boolean, click: () => TakenClick | undefined = () => undefined): DoorStepEnv {
    const { principal } = holder.row
    const declaration = holder.row.declaration as CryptoIntegration
    const codes = codesOf(declaration, holder.door)
    const rows = (): Row[] => codes.flatMap((code) => deps.groupsOf(code).filter((group) => tools.holds(code, group)).map((group): Row => [code, group]))
    const missing = (wanted: readonly Row[]): Row[] => wanted.filter(([code, group]) => !tools.holds(code, group))

    return {
      page: async (event, state) => await deps.page(principal as string, [holder.code, held.door.name, event, state]),
      tools,
      codes,
      unnamed: (code) => { unnamed(held.door.name, code) },
      gone: () => tools.abandoned.aborted || !tools.caller.stillOn(origin),
      held: rows,
      async ask (wanted, also) {
        let open = asking.find(tools, origin)
        while (open !== undefined && missing(wanted).length > 0) {
          await untilSettledOrAborted(open, tools.abandoned)
          if (tools.abandoned.aborted) return
          open = asking.find(tools, origin)
        }
        const lacking = missing(wanted)
        if (lacking.length === 0) return
        const ended = also.length === 0 ? undefined : deps.also?.note(origin, holder.code, holder.row.name, also)
        try {
          const started = tools.ask([...new Set(lacking.map(([code]) => code))], [...new Set(lacking.map(([, group]) => group))])
          asking.keep(tools, origin, started)
          await started
        } finally {
          ended?.()
        }
      },
      revoke (wanted) {
        const took = wanted.map(([code, group]) => tools.revoke(code, group)).some(Boolean)
        // An origin that held nothing leaves no mark: a page with no grant cannot make the wallet write state.
        if (took) for (const [code, group] of wanted) if (declaration.codes.includes(code)) deps.disconnected?.(origin, code, group)
        return took
      },
      keys: async (asks) => await deps.keys(origin, holder.code, asks, named || tools.holds(holder.code, ADDRESSES), tools.abandoned),
      pay: async (order) => {
        if (deps.pay === undefined) throw Object.assign(new Error('this browser has no payments'), { name: 'OrivonError', code: 'unavailable' })
        return await deps.pay(origin, order, tools, { name: holder.row.name, codes, strike: (reason) => { deps.strike(principal as string, `page: ${reason}`) } }, click())
      },
      nonces: deps.nonces ?? siteNonces
    }
  }

  const failed = (held: HeldDoor, kind: 'declined' | 'absent'): CompatReply => ({ ok: false, ...held.door[kind] })
  const internal: CompatReply = { ok: false, code: -32603, message: 'Internal error' }

  /** Whether the site holds anything of the coins of the Crypto that declared the door. One that does not is a stranger to it. */
  const holdsAny = (tools: CompatTools, held: HeldDoor): boolean => held.codes.some((code) => deps.groupsOf(code).some((group) => tools.holds(code, group)))

  /** `env` with a note of how far a stranger's request came: whether the person was asked anything, and whether they paid. */
  function noted (env: DoorStepEnv): { readonly env: DoorStepEnv, readonly asked: () => boolean, readonly paid: () => boolean } {
    let asked = false
    let paid = false
    return {
      asked: () => asked,
      paid: () => paid,
      env: {
        ...env,
        ask: async (rows, also) => { asked = true; await env.ask(rows, also) },
        pay: async (order) => {
          asked = true
          try {
            const receipt = await env.pay(order)
            paid = true
            return receipt
          } catch (error) {
            // Any other end is of a payment the person confirmed: the Crypto words it, because the page must not read that nothing was paid.
            paid = !UNPAID.includes((error as { code?: unknown } | null)?.code)
            throw error
          }
        }
      }
    }
  }

  function replyOf (outcome: DoorOutcome, held: HeldDoor, principal: string): CompatReply {
    switch (outcome.do) {
      case 'answer': return { ok: true, result: outcome.value }
      case 'fail': return { ok: false, code: outcome.code, message: outcome.message, ...(outcome.data === undefined ? {} : { data: outcome.data }) }
      // A page that left or gave up reads nothing; what it would read is the decline of a question it was not there to answer.
      case 'gone': return failed(held, 'declined')
      case 'unanswered': return failed(held, 'absent')
      case 'broke':
        deps.strike(principal, `page: ${outcome.reason}`)
        return internal
      case 'events':
        deps.strike(principal, 'page: answered a request with events')
        return internal
    }
  }

  return {
    async request (origin: string, request: DoorRequest, tools: CompatTools): Promise<CompatReply> {
      const held = deps.doors().find((each) => each.door.name === request.door)
      if (held === undefined) return internal
      const name = requestName(request.method, request.args)
      const asks = held.door.asks.includes(name)
      const tell = (told: PlainValue): void => { if (tools.caller.id !== undefined && tools.caller.stillOn(origin)) deps.events.told(tools.caller.id, origin, held.door.name, told) }
      // The click behind a request that asks is read before the first wait: the Crypto may take longer to order a payment than a click lasts. It is spent only by the one payment it is
      // handed to, so that a request that pays nothing (a connection, a signature) takes no pop-up from the page.
      let seen = asks ? deps.click?.(tools) : undefined
      const handOver = (): TakenClick | undefined => {
        const spend = seen
        seen = undefined
        return spend?.()
      }
      try {
        const holder = holderOf(deps.entries(), held.door.name, held.codes)
        const stranger = !holdsAny(tools, held)
        if (!asks && (stranger || holder === undefined)) {
          const { reply, told, disconnects } = await quietAnswer(held.door, name, request, deps.quietRead)
          if (told !== undefined) tell(told)
          if (disconnects === true) for (const each of held.door.codes ?? []) for (const group of deps.groupsOf(each)) if (tools.holds(each, group)) tools.revoke(each, group)
          return reply
        }
        const code = holder?.code ?? held.codes[0] as StandardCode
        // A connected site's request that asks the person nothing is the Crypto's to answer with no Account there (which network, which methods): a step that needs one is told there is none.
        const there = held.door.accountless === true || await arrived(code, origin)
        if (holder === undefined || (asks && !there)) {
          await notice(origin, tools, code)
          return failed(held, 'declined')
        }
        const { env, asked, paid } = noted(envFor(origin, tools, held, holder, asks, handOver))
        const args = decodePlain(encodeCall(request.args, MAX_TEXT) ?? '', MAX_TEXT)
        if (args === undefined) return { ok: false, code: -32602, message: "The request's parameters could not be sent." }
        const outcome = await runDoor(env, { kind: 'request', method: request.method, args, origin, holds: env.held() as unknown as PlainValue, ...(deps.testNetwork === undefined ? {} : { test: deps.testNetwork }) })
        if (stranger && !paid() && (outcome.do === 'answer' || outcome.do === 'fail' || outcome.do === 'unanswered') && !holdsAny(tools, held)) {
          // After a Not now the page always reads the decline, so a Crypto can tell it nothing by which of the two it ends with.
          return withheld(held.door, asked() || deps.groupsOf(code).some((group) => tools.declined([code], [group])))
        }
        if (outcome.do === 'answer' && outcome.told !== undefined) tell(outcome.told)
        return replyOf(outcome, held, holder.row.principal as string)
      } catch (error) {
        console.error('[wallet] a page door request failed:', error)
        return internal
      }
    },

    async wait (origin, wait, tools) {
      const tab = tools.caller.id
      const held = deps.doors().find((each) => each.door.name === wait.door)
      if (tab === undefined || held === undefined || held.door.events === undefined) return null
      return await deps.events.poll({
        tab,
        frame: wait.frame,
        origin,
        door: held.door.name,
        abandoned: tools.abandoned,
        // What the page is owed, looked for as the page's own reads; nothing when no Crypto answers the door now, and from the door's data for a site that holds nothing.
        watch: async (told) => {
          if (!holdsAny(tools, held)) return quietWatch(held.door, told)
          const holder = holderOf(deps.entries(), held.door.name, held.codes)
          if (holder === undefined) return undefined
          const outcome = await runDoor(envFor(origin, tools, held, holder, false), { kind: 'watch', told }, deps.reads)
          if (outcome.do === 'events') return { events: outcome.events.filter((event) => held.door.events?.includes(event.name) === true), told: outcome.told }
          if (outcome.do === 'broke') deps.strike(holder.row.principal as string, `page: ${outcome.reason}`)
          return undefined
        }
      })
    }
  }
}

/** One wake for a whole door: what its Crypto says changes by itself, as the text to compare with the last. Undefined when no Crypto answers or it could not be read. */
export function createDoorTick (deps: Pick<PageDoorDeps, 'doors' | 'entries' | 'page'>): (door: string) => Promise<string | undefined> {
  return async (name) => {
    const held = deps.doors().find((each) => each.door.name === name)
    const holder = held === undefined ? undefined : holderOf(deps.entries(), name, held.codes)
    if (holder?.row.principal === undefined) return undefined
    try {
      const step = await deps.page(holder.row.principal, [holder.code, name, JSON.stringify({ kind: 'tick' }), null]) as { readonly do?: unknown, readonly state?: unknown } | null
      return step?.do === 'events' && typeof step.state === 'string' ? step.state : undefined
    } catch {
      return undefined
    }
  }
}
