// The messages the browser and a page-hosted integration exchange over the one channel of its host, and the checks on each.
// Plain structured clones only: no function, no port, no object that is not data. Who is speaking is the port a message
// arrived on, so no message names a caller, an origin or a declaration; the browser does not tell the integration whom a
// call serves either (IntegrationCallContext).
import { AGENT_PLAN_LIMITS, BUDGET_REASON, INTEGRATION_LIMITS, USE_LIMITS } from '../contracts/index.js'
import type { CallRow, OrivonErrorCode } from '../contracts/index.js'
import { isGroupId, parseStandardCode } from '../broker/policy/standard-code.js'
import { isUsableName } from '../standards/type-spec.js'
import { fractionOf } from '../protocols/resolution/progress.js'
import { MAX_CONDITION_ID_CHARS, isConditionWords } from './condition-report.js'
import { isProgressLine } from './progress-line.js'
import { statementOf } from './report-facts.js'
import type { ReportFactSet } from './report-facts.js'

/** Most arguments one call carries, the bound `use.call` has. */
const MAX_ARGS = 16
/** Most codes one `ready` lists. */
const MAX_PROVIDED = 64
const MAX_GROUPS = 16
const MAX_HOST_LENGTH = 253
const MAX_ISOLATION_LENGTH = 128

/**
 * The longest the words of a failed call may be that the document tells the browser, in characters: what a function threw, as the log of a report may read it. It is the
 * longest a text record may be (`MAX_TEXT_RECORD_LENGTH`, `src/standards/record-reading.ts`, which this directory may not import).
 */
export const MAX_FAILURE_DETAIL = 2048

/** The most calls an integration may say it answers at once (`OrivonIntegrationHost.provide`). A channel has places for that many beside the ones it keeps for a page the person opened. */
export const MAX_CALLS_AT_ONCE = 48
/** Whether `value` is a number of calls an integration may say it answers at once. */
export const isCallsAtOnce = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CALLS_AT_ONCE
export const CALLS_AT_ONCE_RULE = `atOnce is a whole number from 1 to ${String(MAX_CALLS_AT_ONCE)}`

/** Whether `value` is a block number the browser reads: a whole number from 0 to 9007199254740991, what `IntegrationCallContext.prove` takes. */
export const isProvenBlock = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** What a call may ask of the proof beside an answer (`UseOptions.proof`). */
export type ProofAsk = 'with' | 'only'
export const isProofAsk = (value: unknown): value is ProofAsk => value === 'with' || value === 'only'

/** The server a row another integration brought declared, as a document is told of it: the integration's name and the origin it declared. The way to reach it is a request the browser answers (`row-fetch`), never an address the document dials. */
export interface RowAskEndpoint { readonly name: string, readonly origin: string }
/** The row a call serves, as it crosses to a document: what `IntegrationCallContext.row` carries of it that is data (the fetch of an endpoint row is not). */
export type RowAsk = Pick<CallRow, 'id' | 'own'> & { readonly endpoint?: RowAskEndpoint }
const MAX_ROW_ID = 512
const MAX_OWN_ROW = 64
/** The bounds of the document's reads of the server of a row (`row-fetch`), which the browser holds it to whatever the page says. */
export const ROW_FETCH = { pathChars: 2048, headers: 8, headerChars: 512, responseHeaders: 64, bodyBytes: 8 * 1024 * 1024, inFlightPerCall: 8 } as const
/** A path of the server of a row: from the root, printable ASCII only, no space or fragment. */
const ROW_PATH = /^\/[\x21-\x7e]*$/
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isRowAskEndpoint = (value: unknown): value is RowAskEndpoint => {
  if (!isRecord(value) || !Object.keys(value).every((key) => key === 'name' || key === 'origin')) return false
  const { name, origin } = value
  if (typeof name !== 'string' || name.length === 0 || name.length > INTEGRATION_LIMITS.nameLength || typeof origin !== 'string' || !origin.startsWith('https://') || !URL.canParse(origin)) return false
  const url = new URL(origin)
  return url.origin === origin && url.username === '' && url.password === ''
}
/** Whether `value` is a row as a call carries it: the row's id in the person's order, the name the declaration gave it when it is the integration's own, and the server another integration declared for it. */
export const isRowAsk = (value: unknown): value is RowAsk => {
  if (!isRecord(value)) return false
  const { id, own, endpoint } = value
  return Object.keys(value).every((key) => key === 'id' || key === 'own' || key === 'endpoint') && typeof id === 'string' && id.length > 0 && id.length <= MAX_ROW_ID && (own === undefined || (typeof own === 'string' && own.length > 0 && own.length <= MAX_OWN_ROW)) && (endpoint === undefined || isRowAskEndpoint(endpoint)) && (endpoint === undefined || own === undefined)
}
/** The row as the call message carries it: a copy of the fields it names and no other. */
const rowAskOf = (row: RowAsk): RowAsk => ({ id: row.id, ...(row.own === undefined ? {} : { own: row.own }), ...(row.endpoint === undefined ? {} : { endpoint: { name: row.endpoint.name, origin: row.endpoint.origin } }) })

const MAX_PARTITION = 256
/** The most partitions one `forget` message names. */
export const MAX_FORGET_PARTITIONS = 64
/** Whether `value` is a partition stamp: opaque text the browser made, never empty and bounded. */
export const isPartition = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_PARTITION
/** Whether `value` is a site id: opaque text the browser made (`IntegrationCallContext.siteId`), never empty and bounded as a partition stamp is. */
export const isSiteId = (value: unknown): value is string => isPartition(value)

/**
 * What a document said of why a call failed, as one line of plain text for a log: any run of white space or control characters is one space, and it is cut to `MAX_FAILURE_DETAIL`.
 * Nothing but text is taken, and nothing that is empty once cleaned. The words are the integration's own and are never handed to a caller; a person reads them only on the pages of a tunnel integration, cleaned again and quoted as the tunnel's own.
 */
export function failureDetailOf (value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = (value.length > MAX_FAILURE_DETAIL * 2 ? value.slice(0, MAX_FAILURE_DETAIL * 2) : value).replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return cleaned === '' ? undefined : cleaned.length > MAX_FAILURE_DETAIL ? cleaned.slice(0, MAX_FAILURE_DETAIL) : cleaned
}

/**
 * The sizes of a tunnel stream, which the browser enforces and the host document keeps to: the bytes either side may have sent that
 * the other has not taken, and the most one frame carries. A stream's bytes travel on a port of its own, not on this channel.
 */
export const TUNNEL_STREAM = { windowBytes: 256 * 1024, frameBytes: 64 * 1024 } as const

/**
 * The browser asks the integration to answer a call, to stop one, hands back an answer to a request of its own, or opens a tunnel stream. A `call` carries
 * `deadlineAt` as the moment it must be answered by, or `Infinity` when the browser sets no time for it (a function of an Account that declares no deadline).
 */
export type ToIntegration =
  /** `proof` only when the caller asked: what `UseOptions.proof` said, handed on as `IntegrationCallContext.proof`. `row` only on a `canonical` or `mount` that serves a "Load sites from" row, handed on as `IntegrationCallContext.row`. `partition` only on a call that serves a site's own request, handed on as `IntegrationCallContext.partition`. `siteId` only on a call that serves a site, handed on as `IntegrationCallContext.siteId`. `passedOver` only when a row above could not be asked, handed on as `IntegrationCallContext.passedOver`. */
  | { readonly type: 'call', readonly id: number, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly depth: number, readonly deadlineAt: number, readonly proof?: ProofAsk, readonly row?: RowAsk, readonly partition?: string, readonly siteId?: string, readonly passedOver?: true }
  /** The partitions the browser retired, for the function `OrivonIntegrationHost.onForget` registered: at most `MAX_FORGET_PARTITIONS`. With `all` the person cleared cached data, every stamp is retired and `partitions` is empty. `siteIds` only on a Delete: the site ids of the retired sites that this integration was handed, at most `MAX_FORGET_PARTITIONS`, beside the stamps the Delete retired or, when the host holds none of them, alone; a clear names none. */
  | { readonly type: 'forget', readonly id: number, readonly partitions: readonly string[], readonly all?: true, readonly siteIds?: readonly string[] }
  | { readonly type: 'cancel', readonly id: number }
  /** Asks for the next item of the stream the integration answered call `id` with (a `reply` with `stream`), one read at a time. */
  | { readonly type: 'pull', readonly id: number }
  /** The answer to the integration's own `pull` of the stream it opened with the `call-code` `id`. */
  | { readonly type: 'step', readonly id: number, readonly ok: true, readonly done: boolean, readonly value: unknown }
  | { readonly type: 'step', readonly id: number, readonly ok: false, readonly code: OrivonErrorCode, readonly platformCode?: typeof BUDGET_REASON }
  /** `proven` and `block` only for the answer to a `call-code` that asked for proof: whether the integration that answered said the answer is proven, and the block it said it proved it at. */
  | { readonly type: 'answer', readonly id: number, readonly ok: true, readonly value: unknown, readonly proven?: boolean, readonly block?: number }
  /** `platformCode` is `BUDGET_REASON` when the failure is a `limit` that is a spent daily budget, the one `platformCode` a document may rely on, and is absent otherwise. */
  | { readonly type: 'answer', readonly id: number, readonly ok: false, readonly code: OrivonErrorCode, readonly platformCode?: typeof BUDGET_REASON }
  | { readonly type: 'tunnel-open', readonly id: number, readonly host: string, readonly port: number, readonly isolation: string }
  /** A datagram channel for one identity: the stream has no far end of its own, since each datagram names one. */
  | { readonly type: 'tunnel-open', readonly id: number, readonly kind: 'udp', readonly isolation: string }
  /** The answer to a `row-fetch`: the server's response as data, its body read to the end within `ROW_FETCH.bodyBytes`. A failure carries the code alone. */
  | { readonly type: 'row-fetched', readonly id: number, readonly ok: true, readonly status: number, readonly statusText: string, readonly headers: ReadonlyArray<readonly [string, string]>, readonly body: Uint8Array }
  | { readonly type: 'row-fetched', readonly id: number, readonly ok: false, readonly code: OrivonErrorCode }

/**
 * What the integration says. `id` of a `reply` and of a `progress` is the id of the `call` it answers; the `id` of `use` and `call-code` is the
 * integration's own, and the `answer` that comes back carries it. `serving` is the id of a `call` the integration is still
 * answering, which this request is made inside.
 */
export type FromIntegration =
  /** `atOnce` is the largest number of calls a `provide` said the document answers at once, absent while none said one. `tunnel` says `provideTunnel` has run, and `datagrams` that it was given an opener of datagram channels too. */
  | { readonly type: 'ready', readonly provides: readonly string[], readonly atOnce?: number, readonly tunnel?: boolean, readonly datagrams?: boolean }
  /** The host's preload refused to take `code` because the implementation lacks `missing`, functions of the standard that the integration was built without. */
  | { readonly type: 'lacks', readonly code: string, readonly missing: readonly string[] }
  /** `proven` (true, when the function said its answer is proven by `IntegrationCallContext.prove`) and `block` (the block it said it proved it at) travel beside the value, never inside it. */
  | { readonly type: 'reply', readonly id: number, readonly ok: true, readonly value: unknown, readonly proven?: true, readonly block?: number }
  /** The function returned an async iterable: the integration holds it under `id` and gives its items to a `pull` one at a time. */
  | { readonly type: 'reply', readonly id: number, readonly ok: true, readonly stream: true }
  /** `detail` is what the function threw, in words for a log (`failureDetailOf`): the one thing of a failure the browser keeps besides its code, and it keeps it only in the log, and there only for a folder loaded for testing. */
  /** `words` is the text a function gave to `OrivonIntegrationHost.unavailable`: the browser cleans it as `conditionWordsOf` does and tells the asker under the integration's name, only for `unavailable`. */
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly code: OrivonErrorCode, readonly detail?: string, readonly words?: string }
  /** The function threw the error `orivonIntegration.refusal` made: it declined the call on purpose. `code` is `invalid`; the asker reads `invalid` and the router's walk ends. `words` is what the function gave the error to tell the asker, told as `unavailable`'s are. */
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly code: 'invalid', readonly refused: true, readonly detail?: string, readonly words?: string }
  /** The function threw the error `orivonIntegration.limit` made: the call reached a bound the integration keeps for its asker. `code` is `limit`; the asker reads `limit` and the router's walk ends. `words` is told as a refusal's are. */
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly code: 'limit', readonly limited: true, readonly detail?: string, readonly words?: string }
  /** The function threw the error `orivonIntegration.unsent` made: its write sent nothing and kept nothing. `code` is `unavailable`, and a function that writes ends the router's walk there; `words` is told as `unavailable`'s are. */
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly code: 'unavailable', readonly unsent: true, readonly detail?: string, readonly words?: string }
  /** The answer to the browser's `pull` of the stream held under `id`: an item, or with `done` the final value. */
  | { readonly type: 'step', readonly id: number, readonly ok: true, readonly done: boolean, readonly value: unknown }
  | { readonly type: 'step', readonly id: number, readonly ok: false, readonly code: OrivonErrorCode, readonly refused?: true, readonly limited?: true }
  | { readonly type: 'use', readonly id: number, readonly codes: readonly string[], readonly groups?: readonly string[] }
  /**
   * With `stream`, a function that streams its result: no `answer` comes back. The browser opens the stream and the integration reads it with `pull`
   * (a failure to open is the answer to the first one) and ends it with `cancel`, both naming `id`.
   */
  | { readonly type: 'call-code', readonly id: number, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly serving?: number, readonly stream?: true, readonly proof?: ProofAsk }
  | { readonly type: 'pull', readonly id: number }
  | { readonly type: 'cancel', readonly id: number }
  /** The page's handler of `OrivonIntegrationHost.onForget` received the partitions of the `forget` message with this id: the browser stops owing them to this host. */
  | { readonly type: 'forgot', readonly id: number }
  /** An AI agent's plan: the calls it intends, as it declared them. Only an AI agent's host may send it; the `answer` is empty when the person accepted it. */
  | { readonly type: 'plan', readonly id: number, readonly steps: readonly unknown[] }
  /** An AI agent asks which mode the person has put it in. Only an AI agent's host may send it; the `answer` carries the mode. */
  | { readonly type: 'mode', readonly id: number }
  /** `failure` is the code the opener refused with, when it refused with one, and `detail` the words it gave (`failureDetailOf`): both only when `ok` is false. An opener that threw something else, or returned no stream, sends neither. */
  | { readonly type: 'tunnel-opened', readonly id: number, readonly ok: boolean, readonly failure?: OrivonErrorCode, readonly detail?: string }
  /** What the call `id` is doing now, for the loading screen of the load it serves. The document sends it for every call in flight, whether or not anyone is looking, and the browser drops what nobody listens to. */
  | { readonly type: 'progress', readonly id: number, readonly detail: string, readonly fraction?: number }
  /**
   * `orivonIntegration.condition(id, words?)`: a report of how the integration stands, or with no `words` the clearing of `id`. `id` is at most 64 characters and is judged by the browser
   * (a report under an id that breaks the rule is dropped and logged, never a strike); `words` is text as `conditionWordsOf` leaves it, or empty when the page gave words that are no text
   * or are empty once cleaned, which the browser drops and logs the same way. `standing` is the page's `{ standing: true }`: the report states what is wrong now, and it comes only with words.
   */
  | { readonly type: 'condition', readonly id: string, readonly words?: string, readonly standing?: true }
  /** `orivonIntegration.report(facts, detail?)`: what a bug report states of the integration. With neither, the page gave a statement that breaks a rule, which the browser logs and drops. */
  | { readonly type: 'report', readonly facts?: ReportFactSet, readonly detail?: string }
  /** A component's background instance ended by itself, in `failure` or by returning (none); the document starts it again on its own wait. */
  | { readonly type: 'background-ended', readonly failure?: OrivonErrorCode }
  /**
   * A read of the server of the row the call `serving` carries (`CallRow.endpoint.fetch`): a path of that one server, to read, with the few headers the browser lets through. The browser
   * names the server itself, from the row, and answers with `row-fetched`; no address, scheme or origin is ever said here.
   */
  | { readonly type: 'row-fetch', readonly id: number, readonly serving: number, readonly path: string, readonly method?: 'GET' | 'HEAD', readonly headers?: Readonly<Record<string, string>> }

export type Parsed<Message> =
  | { readonly ok: true, readonly message: Message }
  /** `id` is the request's own when it could be read, so the refusal can reach it. */
  | { readonly ok: false, readonly id: number | undefined, readonly reason: string }

/** Fields the integration never sets: the browser takes them from its own record of the port, never from a message. */
export const FORBIDDEN_FIELDS: readonly string[] = ['caller', 'origin', 'declarationId', 'depth', 'deadlineAt', 'onBehalfOf']

const CODES: Readonly<Record<OrivonErrorCode, true>> = {
  denied: true, revoked: true, unreachable: true, timeout: true, reset: true, closed: true,
  limit: true, invalid: true, notFound: true, exists: true, internal: true, unavailable: true
}

/**
 * The `platformCode` a failure carries to a document: `BUDGET_REASON` for a `limit` whose engine detail is that one, since it is the one value of
 * `platformCode` a page may rely on (contracts/errors.ts). Every other is the engine's own detail and stays with the browser.
 */
export const budgetReasonOf = (code: OrivonErrorCode, platformCode: unknown): { readonly platformCode?: typeof BUDGET_REASON } =>
  code === 'limit' && platformCode === BUDGET_REASON ? { platformCode: BUDGET_REASON } : {}

/** The error code to carry for whatever a function threw: its own when it is one of the spellings, `unavailable` for anything else. */
export function replyCodeOf (candidate: unknown): OrivonErrorCode {
  return typeof candidate === 'string' && Object.hasOwn(CODES, candidate) ? candidate as OrivonErrorCode : 'unavailable'
}

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

function keysOnly (message: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  for (const key of Reflect.ownKeys(message)) {
    if (typeof key !== 'string') return 'a symbol key'
    if (allowed.includes(key)) continue
    return FORBIDDEN_FIELDS.includes(key) ? `${key} is the browser's to know, not the integration's to say` : `${key} is not a field of this message`
  }
  return undefined
}

const refuse = (id: unknown, reason: string): Parsed<never> => ({ ok: false, id: isId(id) ? id : undefined, reason })

function isCodeList (value: unknown, max: number, each: (item: string) => boolean): value is readonly string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= max && value.every((item) => typeof item === 'string' && each(item))
}

function isArgs (value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && value.length <= MAX_ARGS
}

/** A message from the integration, or why it is refused. Nothing in it is trusted until this has read it. */
/** Whether `code` is a standard code the browser accepts in a message. */
export const isStandardCode = (code: unknown): boolean => typeof code === 'string' && parseStandardCode(code) !== null

export function parseFromIntegration (data: unknown): Parsed<FromIntegration> {
  if (!isRecord(data)) return refuse(undefined, 'not a message')
  const { type, id } = data
  switch (type) {
    case 'ready': {
      const extra = keysOnly(data, ['type', 'provides', 'atOnce', 'tunnel', 'datagrams'])
      if (extra !== undefined) return refuse(undefined, extra)
      if (!Array.isArray(data.provides) || data.provides.length > MAX_PROVIDED || !data.provides.every((code) => typeof code === 'string' && parseStandardCode(code) !== null)) return refuse(undefined, 'provides is a list of standard codes')
      if (data.atOnce !== undefined && !isCallsAtOnce(data.atOnce)) return refuse(undefined, CALLS_AT_ONCE_RULE)
      if (data.tunnel !== undefined && data.tunnel !== true) return refuse(undefined, 'tunnel is true when the integration registered its opener')
      if (data.datagrams !== undefined && typeof data.datagrams !== 'boolean') return refuse(undefined, 'datagrams is true or false')
      return { ok: true, message: { type, provides: [...data.provides as string[]], ...(data.atOnce === undefined ? {} : { atOnce: data.atOnce }), ...(data.tunnel === true ? { tunnel: true } : {}), ...(data.datagrams === true ? { datagrams: true } : {}) } }
    }
    case 'lacks': {
      const extra = keysOnly(data, ['type', 'code', 'missing'])
      if (extra !== undefined) return refuse(undefined, extra)
      if (typeof data.code !== 'string' || parseStandardCode(data.code) === null) return refuse(undefined, 'lacks names a standard code')
      if (!isCodeList(data.missing, MAX_PROVIDED, isUsableName)) return refuse(undefined, 'missing is a list of function names')
      return { ok: true, message: { type, code: data.code, missing: [...data.missing] } }
    }
    case 'reply': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'value', 'code', 'detail', 'stream', 'proven', 'block', 'words', 'refused', 'limited', 'unsent'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a reply names the call it answers')
      if (data.refused !== undefined && (data.refused !== true || data.ok !== false)) return refuse(id, 'only a failure is refused, and it says so with true')
      if (data.limited !== undefined && (data.limited !== true || data.ok !== false || data.refused !== undefined)) return refuse(id, 'only a failure reaches a limit, and it says so with true')
      if (data.unsent !== undefined && (data.unsent !== true || data.ok !== false || data.refused !== undefined || data.limited !== undefined)) return refuse(id, 'only a failure sent nothing, and it says so with true')
      const sideless = !Object.hasOwn(data, 'proven') && !Object.hasOwn(data, 'block') && !Object.hasOwn(data, 'words')
      if (data.stream !== undefined) return data.stream === true && data.ok === true && !Object.hasOwn(data, 'value') && !Object.hasOwn(data, 'code') && !Object.hasOwn(data, 'detail') && sideless ? { ok: true, message: { type, id, ok: true, stream: true } } : refuse(id, 'a stream is an answer with no value and no code')
      if (data.ok === true) {
        if (Object.hasOwn(data, 'code') || Object.hasOwn(data, 'detail') || Object.hasOwn(data, 'words')) return refuse(id, 'an answer carries no code')
        // A mark the browser cannot read is left out, and the answer stays unproven: an answer is proven only by a mark that was heard.
        if (data.proven !== true) return { ok: true, message: { type, id, ok: true, value: data.value } }
        return { ok: true, message: { type, id, ok: true, value: data.value, proven: true, ...(isProvenBlock(data.block) ? { block: data.block } : {}) } }
      }
      if (data.ok !== false || Object.hasOwn(data, 'value') || Object.hasOwn(data, 'proven') || Object.hasOwn(data, 'block')) return refuse(id, 'ok is true or false, and a failure carries a code only')
      // The words are for the log and a document that sends none, or sends what is no text, still has its call answered: they are left out, not refused.
      const detail = failureDetailOf(data.detail)
      const words = typeof data.words === 'string' && data.words.length <= MAX_FAILURE_DETAIL ? data.words : undefined
      if (data.refused === true) return { ok: true, message: { type, id, ok: false, code: 'invalid', refused: true, ...(detail === undefined ? {} : { detail }), ...(words === undefined ? {} : { words }) } }
      if (data.limited === true) return { ok: true, message: { type, id, ok: false, code: 'limit', limited: true, ...(detail === undefined ? {} : { detail }), ...(words === undefined ? {} : { words }) } }
      if (data.unsent === true) return { ok: true, message: { type, id, ok: false, code: 'unavailable', unsent: true, ...(detail === undefined ? {} : { detail }), ...(words === undefined ? {} : { words }) } }
      return { ok: true, message: { type, id, ok: false, code: replyCodeOf(data.code), ...(detail === undefined ? {} : { detail }), ...(words === undefined ? {} : { words }) } }
    }
    case 'step': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'done', 'value', 'code', 'refused', 'limited'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a step names the stream it answers')
      if (data.ok === true) return typeof data.done === 'boolean' && !Object.hasOwn(data, 'code') && !Object.hasOwn(data, 'refused') && !Object.hasOwn(data, 'limited') ? { ok: true, message: { type, id, ok: true, done: data.done, value: data.value } } : refuse(id, 'a step says whether the stream is done, and carries no code')
      if (data.ok !== false || Object.hasOwn(data, 'value') || Object.hasOwn(data, 'done')) return refuse(id, 'ok is true or false, and a failure carries a code only')
      if (data.refused !== undefined && data.refused !== true) return refuse(id, 'a refusal says so with true')
      if (data.limited !== undefined && (data.limited !== true || data.refused !== undefined)) return refuse(id, 'a limit says so with true')
      return { ok: true, message: { type, id, ok: false, code: data.refused === true ? 'invalid' : data.limited === true ? 'limit' : replyCodeOf(data.code), ...(data.refused === true ? { refused: true as const } : {}), ...(data.limited === true ? { limited: true as const } : {}) } }
    }
    case 'forgot': {
      const extra = keysOnly(data, ['type', 'id'])
      if (extra !== undefined) return refuse(id, extra)
      return isId(id) ? { ok: true, message: { type, id } } : refuse(undefined, 'forgot names a forget')
    }
    case 'pull':
    case 'cancel': {
      const extra = keysOnly(data, ['type', 'id'])
      if (extra !== undefined) return refuse(id, extra)
      return isId(id) ? { ok: true, message: { type, id } } : refuse(undefined, `${type} names a stream`)
    }
    case 'use': {
      const extra = keysOnly(data, ['type', 'id', 'codes', 'groups'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a request has an id')
      if (!isCodeList(data.codes, USE_LIMITS.codesPerCall, (code) => parseStandardCode(code) !== null)) return refuse(id, 'codes is a list of standard codes')
      if (data.groups === undefined) return { ok: true, message: { type, id, codes: [...data.codes] } }
      if (!isCodeList(data.groups, MAX_GROUPS, isGroupId)) return refuse(id, 'groups is a list of group names')
      return { ok: true, message: { type, id, codes: [...data.codes], groups: [...data.groups] } }
    }
    case 'call-code': {
      const extra = keysOnly(data, ['type', 'id', 'code', 'fn', 'args', 'serving', 'stream', 'proof'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a request has an id')
      if (typeof data.code !== 'string' || parseStandardCode(data.code) === null || !isUsableName(data.fn) || !isArgs(data.args)) return refuse(id, 'call-code names a code, a function and a list of arguments')
      if (data.stream !== undefined && data.stream !== true) return refuse(id, 'stream is true when the function streams its result')
      if (data.serving !== undefined && !isId(data.serving)) return refuse(id, 'serving is the id of a call')
      if (data.proof !== undefined && !isProofAsk(data.proof)) return refuse(id, 'proof is with or only')
      // A stream has no single answer to prove.
      if (data.proof !== undefined && data.stream !== undefined) return refuse(id, 'a function that streams its result is not asked for proof')
      return { ok: true, message: { type, id, code: data.code, fn: data.fn, args: [...data.args], ...(data.serving === undefined ? {} : { serving: data.serving }), ...(data.stream === undefined ? {} : { stream: true as const }), ...(data.proof === undefined ? {} : { proof: data.proof }) } }
    }
    case 'plan': {
      const extra = keysOnly(data, ['type', 'id', 'steps'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a request has an id')
      if (!Array.isArray(data.steps) || data.steps.length === 0 || data.steps.length > AGENT_PLAN_LIMITS.steps) return refuse(id, 'a plan has 1 to 16 steps')
      return { ok: true, message: { type, id, steps: [...data.steps as unknown[]] } }
    }
    case 'mode': {
      const extra = keysOnly(data, ['type', 'id'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a request has an id')
      return { ok: true, message: { type, id } }
    }
    case 'progress': {
      const extra = keysOnly(data, ['type', 'id', 'detail', 'fraction'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id)) return refuse(undefined, 'a progress line names the call it is about')
      if (!isProgressLine(data.detail)) return refuse(id, 'a progress line is plain text of at most 100 characters')
      if (data.fraction === undefined) return { ok: true, message: { type, id, detail: data.detail } }
      if (fractionOf(data.fraction) === undefined) return refuse(id, 'fraction is a number from 0 to 1')
      return { ok: true, message: { type, id, detail: data.detail, fraction: data.fraction as number } }
    }
    case 'condition': {
      const extra = keysOnly(data, ['type', 'id', 'words', 'standing'])
      if (extra !== undefined) return refuse(undefined, extra)
      if (typeof data.id !== 'string' || data.id.length > MAX_CONDITION_ID_CHARS) return refuse(undefined, `a condition names its matter in text of at most ${String(MAX_CONDITION_ID_CHARS)} characters`)
      if (data.words === undefined) return data.standing === undefined ? { ok: true, message: { type, id: data.id } } : refuse(undefined, 'a standing condition comes with words')
      if (typeof data.words !== 'string' || (data.words !== '' && !isConditionWords(data.words))) return refuse(undefined, 'the words of a condition are plain text of at most 80 characters, or empty')
      if (data.standing === undefined) return { ok: true, message: { type, id: data.id, words: data.words } }
      return data.standing === true ? { ok: true, message: { type, id: data.id, words: data.words, standing: true } } : refuse(undefined, 'a condition is standing as true, or it has no mark')
    }
    case 'report': {
      const extra = keysOnly(data, ['type', 'facts', 'detail'])
      if (extra !== undefined) return refuse(undefined, extra)
      if (data.facts === undefined && data.detail === undefined) return { ok: true, message: { type } }
      const statement = statementOf(data.facts, data.detail)
      return statement === undefined ? refuse(undefined, 'report facts are within the rules of the report member, or neither facts nor detail is sent') : { ok: true, message: { type, ...statement } }
    }
    case 'tunnel-opened': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'failure', 'detail'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id) || typeof data.ok !== 'boolean') return refuse(id, 'tunnel-opened names the stream it answers and whether it opened')
      if (data.ok) return Object.hasOwn(data, 'failure') || Object.hasOwn(data, 'detail') ? refuse(id, 'a stream that opened carries no failure') : { ok: true, message: { type, id, ok: true } }
      // As for a reply, the words are for the log and the person's page of the tunnel: a document that sends none, or sends what is no text, still has its stream answered.
      const detail = failureDetailOf(data.detail)
      const failure = typeof data.failure === 'string' && Object.hasOwn(CODES, data.failure) ? data.failure as OrivonErrorCode : undefined
      return { ok: true, message: { type, id, ok: false, ...(failure === undefined ? {} : { failure }), ...(detail === undefined ? {} : { detail }) } }
    }
    case 'row-fetch': {
      const extra = keysOnly(data, ['type', 'id', 'serving', 'path', 'method', 'headers'])
      if (extra !== undefined) return refuse(id, extra)
      if (!isId(id) || !isId(data.serving)) return refuse(id, 'row-fetch names the call it is made inside')
      if (typeof data.path !== 'string' || data.path.length > ROW_FETCH.pathChars || !ROW_PATH.test(data.path) || data.path.includes('#')) return refuse(id, 'a path of the server of a row is printable text from the root, with no fragment')
      if (data.method !== undefined && data.method !== 'GET' && data.method !== 'HEAD') return refuse(id, 'a row is read with GET or HEAD')
      const headers = data.headers
      if (headers !== undefined && (!isRecord(headers) || Object.keys(headers).length > ROW_FETCH.headers || !Object.entries(headers).every(([name, value]) => name.length > 0 && name.length <= ROW_FETCH.headerChars && typeof value === 'string' && value.length <= ROW_FETCH.headerChars))) return refuse(id, 'headers are a few pairs of short text')
      return { ok: true, message: { type, id, serving: data.serving, path: data.path, ...(data.method === undefined ? {} : { method: data.method }), ...(headers === undefined ? {} : { headers: { ...headers as Record<string, string> } }) } }
    }
    case 'background-ended': {
      const extra = keysOnly(data, ['type', 'failure'])
      if (extra !== undefined) return refuse(undefined, extra)
      if (data.failure === undefined) return { ok: true, message: { type } }
      if (typeof data.failure !== 'string' || !Object.hasOwn(CODES, data.failure)) return refuse(undefined, 'failure is one of the error codes')
      return { ok: true, message: { type, failure: data.failure as OrivonErrorCode } }
    }
    default:
      return refuse(id, 'an unknown message type')
  }
}

/** A failure the browser tells the document: its code, and `BUDGET_REASON` with a `limit` only; any other `platformCode`, or one with another code, is refused. */
function failureOf (type: 'step' | 'answer', id: number, data: Record<string, unknown>): Parsed<Extract<ToIntegration, { ok: false }>> {
  const code = replyCodeOf(data.code)
  if (!Object.hasOwn(data, 'platformCode')) return { ok: true, message: { type, id, ok: false, code } }
  return code === 'limit' && data.platformCode === BUDGET_REASON ? { ok: true, message: { type, id, ok: false, code, platformCode: BUDGET_REASON } } : refuse(id, 'a failure carries a platformCode only for a limit, and only the budget reason')
}

/** A message from the browser, as the host document reads it. */
export function parseToIntegration (data: unknown): Parsed<ToIntegration> {
  if (!isRecord(data)) return refuse(undefined, 'not a message')
  const { type, id } = data
  if (!isId(id)) return refuse(undefined, 'a message names its request')
  switch (type) {
    case 'call': {
      const extra = keysOnly(data, ['type', 'id', 'code', 'fn', 'args', 'depth', 'deadlineAt', 'proof', 'row', 'partition', 'siteId', 'passedOver'])
      if (extra !== undefined) return refuse(id, extra)
      const { code, fn, args, depth, deadlineAt, proof, row, partition, siteId, passedOver } = data
      if (typeof code !== 'string' || parseStandardCode(code) === null || !isUsableName(fn) || !isArgs(args)) return refuse(id, 'call names a code, a function and a list of arguments')
      if (typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 1 || typeof deadlineAt !== 'number' || !(Number.isFinite(deadlineAt) || deadlineAt === Number.POSITIVE_INFINITY)) return refuse(id, 'call carries its depth and its deadline')
      if (proof !== undefined && !isProofAsk(proof)) return refuse(id, 'proof is with or only')
      if (passedOver !== undefined && passedOver !== true) return refuse(id, 'passedOver is true or left out')
      if (row !== undefined && !isRowAsk(row)) return refuse(id, 'row names a row of the load order')
      if (partition !== undefined && !isPartition(partition)) return refuse(id, 'partition is the text the browser stamped a site with')
      if (siteId !== undefined && !isSiteId(siteId)) return refuse(id, 'siteId is the text the browser made for a site')
      return { ok: true, message: { type, id, code, fn, args: [...args], depth, deadlineAt, ...(proof === undefined ? {} : { proof }), ...(row === undefined ? {} : { row: rowAskOf(row) }), ...(partition === undefined ? {} : { partition }), ...(siteId === undefined ? {} : { siteId }), ...(passedOver === undefined ? {} : { passedOver }) } }
    }
    case 'forget': {
      const extra = keysOnly(data, ['type', 'id', 'partitions', 'all', 'siteIds'])
      if (extra !== undefined) return refuse(id, extra)
      const { partitions, all, siteIds } = data
      if (all !== undefined && all !== true) return refuse(id, 'all is true or absent')
      // A clear names no stamp: it retires every one. It names no site id either: an id outlasts a clear.
      if (all === true) return Array.isArray(partitions) && partitions.length === 0 && siteIds === undefined ? { ok: true, message: { type, id, partitions: [], all: true } } : refuse(id, 'a forget of all names no partition and no site id')
      if (siteIds !== undefined && (!Array.isArray(siteIds) || siteIds.length > MAX_FORGET_PARTITIONS || !siteIds.every(isSiteId))) return refuse(id, 'forget names at most 64 site ids')
      // The ids a Delete ended may come alone: a host handed an id after a clear holds no stamp the Delete retires.
      const idsAlone = Array.isArray(siteIds) && siteIds.length > 0 && Array.isArray(partitions) && partitions.length === 0
      if (!Array.isArray(partitions) || (partitions.length === 0 && !idsAlone) || partitions.length > MAX_FORGET_PARTITIONS || !partitions.every(isPartition)) return refuse(id, 'forget names between one and 64 partitions, or site ids alone')
      return { ok: true, message: { type, id, partitions: [...partitions], ...(siteIds === undefined ? {} : { siteIds: [...siteIds] }) } }
    }
    case 'cancel':
    case 'pull': {
      const extra = keysOnly(data, ['type', 'id'])
      return extra === undefined ? { ok: true, message: { type, id } } : refuse(id, extra)
    }
    case 'step': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'done', 'value', 'code', 'platformCode'])
      if (extra !== undefined) return refuse(id, extra)
      if (data.ok === true) return typeof data.done === 'boolean' && !Object.hasOwn(data, 'code') && !Object.hasOwn(data, 'platformCode') ? { ok: true, message: { type, id, ok: true, done: data.done, value: data.value } } : refuse(id, 'a step says whether the stream is done, and carries no code')
      if (data.ok !== false || Object.hasOwn(data, 'value') || Object.hasOwn(data, 'done')) return refuse(id, 'ok is true or false, and a failure carries a code only')
      return failureOf(type, id, data)
    }
    case 'answer': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'value', 'code', 'platformCode', 'proven', 'block'])
      if (extra !== undefined) return refuse(id, extra)
      if (data.ok === true) {
        if (Object.hasOwn(data, 'code') || Object.hasOwn(data, 'platformCode')) return refuse(id, 'an answer carries no code')
        if (!Object.hasOwn(data, 'proven')) return Object.hasOwn(data, 'block') ? refuse(id, 'a block belongs to a proven answer') : { ok: true, message: { type, id, ok: true, value: data.value } }
        if (typeof data.proven !== 'boolean' || (Object.hasOwn(data, 'block') && (data.proven !== true || !isProvenBlock(data.block)))) return refuse(id, 'an answer says whether it is proven, and names a block only when it is')
        return { ok: true, message: { type, id, ok: true, value: data.value, proven: data.proven, ...(Object.hasOwn(data, 'block') ? { block: data.block as number } : {}) } }
      }
      if (Object.hasOwn(data, 'proven') || Object.hasOwn(data, 'block')) return refuse(id, 'a failure carries a code only')
      if (data.ok !== false || Object.hasOwn(data, 'value')) return refuse(id, 'ok is true or false, and a failure carries a code only')
      return failureOf(type, id, data)
    }
    case 'row-fetched': {
      const extra = keysOnly(data, ['type', 'id', 'ok', 'status', 'statusText', 'headers', 'body', 'code'])
      if (extra !== undefined) return refuse(id, extra)
      if (data.ok === false) return Object.hasOwn(data, 'status') || Object.hasOwn(data, 'body') ? refuse(id, 'a failure carries a code only') : { ok: true, message: { type, id, ok: false, code: replyCodeOf(data.code) } }
      const { status, statusText, headers, body } = data
      const pairs = Array.isArray(headers) && headers.length <= ROW_FETCH.responseHeaders && headers.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string')
      if (data.ok !== true || typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status > 599 || typeof statusText !== 'string' || statusText.length > 128 || !pairs || !(body instanceof Uint8Array) || body.byteLength > ROW_FETCH.bodyBytes) return refuse(id, 'row-fetched is a status, its words, a few header pairs and a body within the bound')
      return { ok: true, message: { type, id, ok: true, status, statusText, headers: (headers as Array<[string, string]>).map(([name, value]): [string, string] => [name, value]), body } }
    }
    case 'tunnel-open': {
      const udp = data.kind !== undefined
      const extra = keysOnly(data, udp ? ['type', 'id', 'kind', 'isolation'] : ['type', 'id', 'host', 'port', 'isolation'])
      if (extra !== undefined) return refuse(id, extra)
      const { kind, host, port, isolation } = data
      if (udp && kind !== 'udp') return refuse(id, 'the only kind a tunnel-open names is udp')
      if (!udp && (typeof host !== 'string' || host.length === 0 || host.length > MAX_HOST_LENGTH || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535)) return refuse(id, 'tunnel-open names a host and a port')
      if (typeof isolation !== 'string' || isolation.length === 0 || isolation.length > MAX_ISOLATION_LENGTH) return refuse(id, 'tunnel-open carries the isolation token of the connection')
      return { ok: true, message: udp ? { type, id, kind: 'udp', isolation } : { type, id, host: host as string, port: port as number, isolation } }
    }
    default:
      return refuse(id, 'an unknown message type')
  }
}
