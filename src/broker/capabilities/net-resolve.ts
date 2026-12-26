// `orivon.net.resolve`: the DNS records of one type a name has. ../policy/dns-question.ts decides who may ask what,
// ../dns/message.ts writes and reads the messages, and this file picks the way out: the app's route, or where the
// person has names asked (../dns/options.ts). Nothing is kept once a question is answered.

import { randomInt } from 'node:crypto'
import type { CapabilityKind, DnsRecord, Pattern, ResolveOptions } from '../../contracts/index.js'
import { askServers, DnsTransportError } from '../adapters/dns-classic.js'
import { postThroughRoute } from '../adapters/dns-https.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import { addressHints, buildQuery, DnsMessageError, parseAnswer, targetName } from '../dns/message.js'
import type { AnswerRecord } from '../dns/message.js'
import type { DnsResolveOptions } from '../dns/options.js'
import { errnoOf, fail } from '../errors.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { HandleTable } from '../handles/handles.js'
import { isOrivonError } from '../io-errors.js'
import { isPublicUnicast } from '../policy/address.js'
import { checkQuestion, mayFollow, questionName, typeNumber } from '../policy/dns-question.js'
import { proxyProbeUrl } from '../policy/proxy-guard.js'
import { withDeadline } from '../route/deadline.js'
import { sameWay } from './net-reroute.js'
import type { CallWay, Route } from '../route/provider.js'

/** Response codes by Node's `dns` names; any other is an answer that cannot be read. */
const RCODE_NAMES: ReadonlyMap<number, string> = new Map([[1, 'EFORMERR'], [2, 'ESERVFAIL'], [3, 'ENOTFOUND'], [4, 'ENOTIMP'], [5, 'EREFUSED']])
const TYPE_A = 1
const TYPE_AAAA = 28

const noAnswer = (platformCode: string): Error => fail('unreachable', 'the question got no answer', undefined, platformCode)

const TYPE_CNAME = 5
const TYPE_DNAME = 39
const TYPE_SVCB = 64
const TYPE_HTTPS = 65

/** An address as its 4 or 16 bytes, judged as `lookup` judges one. */
function publicBytes (data: Uint8Array): boolean {
  if (data.length === 4) return isPublicUnicast(data.join('.'))
  const groups = Array.from({ length: 8 }, (_, i) => (((data[i * 2] ?? 0) << 8) | (data[i * 2 + 1] ?? 0)).toString(16))
  return isPublicUnicast(groups.join(':'))
}

/** `lookup`'s rule for the addresses in an answer: one an app could never connect to is not told to it, hints included. */
function addressAllowed ({ type, data }: AnswerRecord): boolean {
  if (type === TYPE_SVCB || type === TYPE_HTTPS) {
    try {
      return addressHints(data).every(publicBytes)
    } catch {
      return false
    }
  }
  if (type !== TYPE_A && type !== TYPE_AAAA) return true
  if (data.length !== (type === TYPE_A ? 4 : 16)) throw noAnswer('EBADRESP')
  return publicBytes(data)
}

/** The records on the way from the name asked, or undefined where an alias leads to a name the app may not ask. */
function followed (records: readonly AnswerRecord[], asked: string, allowed: (target: string) => boolean): readonly AnswerRecord[] | undefined {
  const names = new Set([asked])
  // A set visits what is added to it while it is read, in whatever order the aliases came.
  for (const name of names) {
    for (const record of records) {
      if (record.type !== TYPE_CNAME || record.name !== name) continue
      const target = targetName(record.data)
      if (!names.has(target) && !allowed(target)) return undefined
      names.add(target)
    }
  }
  return records.filter((record) => names.has(record.name) || (record.type === TYPE_DNAME && [...names].some((name) => name.endsWith(`.${record.name}`))))
}

interface Pending { readonly answer: Promise<readonly DnsRecord[]>, readonly stop: AbortController, waiters: number }

/** One question on its way is shared by those who ask it meanwhile; it is abandoned once the last of them leaves. */
function createSharedQuestions (): (key: string, signal: AbortSignal, ask: (signal: AbortSignal) => Promise<readonly DnsRecord[]>) => Promise<readonly DnsRecord[]> {
  const pending = new Map<string, Pending>()
  return async (key, signal, ask) => {
    let entry = pending.get(key)
    if (entry === undefined) {
      const stop = new AbortController()
      const answer = ask(stop.signal)
      entry = { answer, stop, waiters: 0 }
      pending.set(key, entry)
      const forget = (): void => { if (pending.get(key)?.answer === answer) pending.delete(key) }
      answer.then(forget, forget)
    }
    const joined = entry
    joined.waiters += 1
    const leave = (): void => {
      joined.waiters -= 1
      if (joined.waiters > 0) return
      joined.stop.abort()
      if (pending.get(key) === joined) pending.delete(key)
    }
    signal.addEventListener('abort', leave, { once: true })
    try {
      return await joined.answer
    } finally {
      signal.removeEventListener('abort', leave)
    }
  }
}

/** A name for each way out, so a question on its way through one tunnel is never joined by an origin that has moved to another. */
function createWayNames (): (route: Route | undefined) => string {
  const names = new WeakMap<object, string>()
  let made = 0
  return (route) => {
    if (route === undefined) return 'direct'
    const known = names.get(route.provider)
    if (known !== undefined) return known
    const name = `route ${String(++made)}`
    names.set(route.provider, name)
    return name
  }
}

export interface ResolveCapabilityOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  /** The grants a lookup is read from (./net.ts). */
  readonly outbound: readonly CapabilityKind[]
}

export function createResolve ({ deps, handleTable, ledger, canonical, outbound }: ResolveCapabilityOptions): (origin: string, opts: ResolveOptions, way?: CallWay) => Promise<readonly DnsRecord[]> {
  const shared = createSharedQuestions()
  const wayOf = createWayNames()

  /** Sends the query the one way this app's question may leave, and answers the reply's bytes. */
  async function send (dns: DnsResolveOptions, route: Route | undefined, stillDirect: () => boolean, name: string, query: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
    const where = dns.where(route !== undefined)
    if (route !== undefined) {
      // The system's servers are on the local network, which a route does not reach: nothing is asked instead.
      if (where.kind !== 'doh') throw fail('denied', 'the app\'s route cannot carry this computer\'s DNS; choose a Secure DNS provider')
      return await withDeadline(signal, async (attempt) => await postThroughRoute(route, where.url, query, attempt, dns.routedCa), route.provider.dialBudgetMs)
    }
    // T20, as `lookup`: asked before anything leaves, since no proxy sees the question.
    const probeUrl = proxyProbeUrl(name)
    if (probeUrl === null) throw fail('denied', 'the hostname was not authorised by any held network grant')
    if (await deps.proxyConfigured(probeUrl)) throw fail('denied', 'a system proxy is configured; net.resolve refuses to bypass it')
    if (signal.aborted) throw fail('revoked', 'the grant authorising this question was withdrawn')
    // A tab may have taken a tunnel while the system was asked about its proxy.
    if (!stillDirect()) throw fail('revoked', 'the way this origin reaches the network changed while asking')
    return where.kind === 'doh' ? await dns.post(where.url, query, signal) : await askServers(dns.systemServers(), query, signal)
  }

  async function ask (dns: DnsResolveOptions, route: Route | undefined, stillDirect: () => boolean, name: string, type: number, patterns: readonly Pattern[], signal: AbortSignal): Promise<readonly DnsRecord[]> {
    const question = { id: randomInt(0, 0x10000), name, type }
    let answer
    try {
      answer = parseAnswer(await send(dns, route, stillDirect, name, buildQuery(question), signal), question)
    } catch (error) {
      if (isOrivonError(error)) throw error
      if (error instanceof DnsMessageError) throw noAnswer('EBADRESP')
      if (error instanceof DnsTransportError) throw noAnswer(error.code)
      throw noAnswer(errnoOf(error) ?? 'ECONNREFUSED')
    }
    if (answer.rcode !== 0) throw noAnswer(RCODE_NAMES.get(answer.rcode) ?? 'EBADRESP')
    // A truncated answer that came this far was cut over TCP or HTTPS too: it is not the whole answer.
    if (answer.truncated) throw noAnswer('EBADRESP')
    let onTheWay
    try {
      onTheWay = followed(answer.records, name, (target) => mayFollow(patterns, name, target, dns.servesName))
    } catch {
      throw noAnswer('EBADRESP')
    }
    if (onTheWay === undefined) throw noAnswer('ENOTFOUND')
    const kept = onTheWay.filter(addressAllowed)
    // Answered as a name that does not exist, so a name that only has addresses of this network is not told apart.
    if (kept.length < onTheWay.length && !kept.some((record) => record.type === type)) throw noAnswer('ENOTFOUND')
    return kept
  }

  return async function resolve (origin, opts, way) {
    const key = canonical(origin)
    const type = typeNumber(opts.type)
    const asked = questionName(opts.hostname)
    if (type === undefined || asked === undefined) throw fail('invalid', 'net.resolve takes a DNS name and a record type that can be asked for')
    const dns = deps.dns
    const servesName = dns?.servesName ?? (() => false)

    let held: { readonly grantId: string, readonly patterns: readonly Pattern[], readonly exists: boolean } | undefined
    for (const capability of outbound) {
      const grant = ledger.currentGrant(key, capability)
      if (grant === undefined) continue
      const decision = checkQuestion(grant.patterns, asked, type, servesName)
      if (decision.allowed) { held = { grantId: grant.id, patterns: grant.patterns, exists: decision.exists }; break }
    }
    if (held === undefined) throw fail('denied', 'the hostname was not authorised by any held network grant')
    if (!held.exists) throw fail('unreachable', 'the name does not exist', undefined, 'ENOTFOUND')
    if (dns === undefined) throw fail('denied', 'this broker asks no DNS server')
    // By the way of the page that asks, as its sockets go.
    const route = deps.routeFor?.(key, way)
    const stillDirect = sameWay(deps.routeFor, { key, way, route }) ?? (() => true)

    return await handleTable.run(key, { on: 'grant', grantId: held.grantId }, async (signal) => {
      if (signal.aborted) throw fail('revoked', 'the grant authorising this question was withdrawn')
      // Keyed by app and by way out, so no app's question, or route, answers another's.
      const sharedKey = `${key}\n${wayOf(route)}\n${asked}\n${String(type)}`
      return await shared(sharedKey, signal, async (stop) => await ask(dns, route, stillDirect, asked, type, held.patterns, stop))
    }, opts.signal)
  }
}
