// WEB_FETCH_0_1 answered by the browser itself, for the caller that asked: one page read as text, by the person's own route, after the person
// said yes to its website. A site's name never reaches the page; the address and the page never reach a report or the log. It is a core
// provider, so no integration can stand in for it and skip the question or the fence.
import { fail } from '../../../broker/errors.js'
import { parsePrincipal, type Principal } from '../../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../../contracts/index.js'
import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import type { FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import type { OwnFetch } from '../../route/own-requests.js'
import { msLeft, routeOriginOf, servedBy, type BuiltinEnvironment } from '../builtin-providers/environment.js'
import type { CodeProvider } from '../standard-router.js'
import { createFetchRecord, type FetchRecord, type ReadSummary } from './fetch-record.js'
import { createOriginAnswers, type AnswerCounts, type AnswerStorage, type OriginAnswers } from './origin-answers.js'
import type { ReadRoad } from '../../route/public-read/proxy-road.js'
import { PageFailure, readPage } from './read-page.js'

export const WEB_FETCH_PROVIDER_ID = 'builtin-web-fetch'
export const WEB_FETCH_CODE = 'WEB_FETCH_0_1'

/** What the person is asked: this caller wants to read this page. `sender` is the tab the chain began in, where the question is drawn. */
export interface ReadQuestion {
  readonly caller: Principal
  readonly url: URL
  readonly sender?: number
}

/**
 * `refuse`: the person said no, which is kept for the run. `refuse-all`: no to this website and to every other the caller asks about, kept for the run and
 * meant for a site alone. `dismissed`: the call ended before the person answered, which is not remembered.
 */
export type PersonsAnswer = 'allow' | 'refuse' | 'refuse-all' | 'dismissed'

/** What the browser gives the provider: the route a request leaves by, how the names on it are judged, and a way to ask the person. */
export interface WebFetchHost {
  /** A read for the page in the web contents `sender` leaves as that page does, any other as `routeOrigin`. `road` says which road the last request of the read took, for the report's counts; a route that does not say counts nowhere. */
  readonly route: (routeOrigin: string | undefined, sender?: number) => { readonly fence: FenceHost, readonly send: OwnFetch, readonly road?: () => ReadRoad | undefined }
  readonly ask: (question: ReadQuestion, signal: AbortSignal) => Promise<PersonsAnswer>
  /** Whether the person's mode answers the question about a website with a yes, so it is not asked. Asked only where the question would be drawn; absent, none is answered. */
  readonly answeredByMode?: AnsweredByMode
  /** Ports a page may name beside 443; empty in every build but a test build. */
  readonly extraPorts?: () => readonly string[]
}

export interface WebFetchReport {
  readonly answers: AnswerCounts
  readonly reads: readonly ReadSummary[]
  /** The reads of the run by the road they took (`server`, `proxied`, `unjudged`, `inside-proxy`, `pinned`), above zero only: counts alone. */
  readonly roads: Readonly<Record<string, number>>
}

export interface WebFetch {
  readonly provider: CodeProvider
  readonly answers: OriginAnswers
  readonly record: FetchRecord
  report (): WebFetchReport
  /** Forgets the answers and the reads that name the site at `origin`: as the caller's site, or as the website read. */
  forgetSite (origin: string): void
  /** Forgets every answer the person gave. */
  forgetAnswers (): void
  /** Forgets the reads that began from `from` to `to`: the span the person's history forgot. */
  forgetReads (from: number, to: number): void
}

export interface WebFetchOptions {
  readonly env: BuiltinEnvironment
  readonly host: WebFetchHost
  /** Where an Allow is kept; absent, it lasts the run (a private session). */
  readonly storage?: AnswerStorage | undefined
}

/**
 * What a read refused for its proxy says: the setting that can be changed, and nothing of the proxy. The refusal is the same for every address the proxy
 * serves, so it tells a caller nothing about a name.
 */
export const PROXY_WORDS = "no page is read while the browser's proxy is on this computer or a local network: change the proxy in the system's network settings to one outside it, or to none"

/** One wording for each code: what a caller learns is the code, never why. */
const WORDS: Readonly<Partial<Record<OrivonErrorCode, string>>> = {
  invalid: 'the address cannot be read',
  denied: 'this page was not allowed',
  timeout: 'the page did not arrive in time'
}

export function createWebFetch ({ env, host, storage }: WebFetchOptions): WebFetch {
  const answers = createOriginAnswers(storage, env.now)
  const record = createFetchRecord()
  /** The questions open now, by caller and website: a second read of a website being asked about waits for the same answer. */
  const asking = new Map<string, { readonly answer: Promise<PersonsAnswer>, readonly by: AbortSignal }>()
  /** What ends the questions open now, by caller: a Refuse all ends the others the site has waiting. */
  const endings = new Map<Principal, Set<AbortController>>()

  /** Turns down every website `caller` asks about, and ends the questions it has waiting, which are then refused without being shown. */
  function refuseAll (caller: Principal): void {
    answers.refuseAll(caller)
    for (const ending of endings.get(caller) ?? []) ending.abort()
  }

  /** `byMode` holds the websites the person's mode already said yes to for the read being made: a redirect inside one is not a second question. */
  async function allowed (question: ReadQuestion, signal: AbortSignal, byMode: Set<string>): Promise<boolean> {
    const { caller, url } = question
    const known = answers.get(caller, url.origin)
    if (known !== undefined) return known === 'allow'
    if (answers.refusesAll(caller)) return false
    // The mode's yes is for this read alone: it is not kept, so the same website asks again once the person leaves that mode.
    if (byMode.has(url.origin)) return true
    if (host.answeredByMode?.(caller, 'website-read') === true) {
      byMode.add(url.origin)
      return true
    }
    const key = `${caller}\n${url.origin}`
    let open = asking.get(key)
    if (open === undefined) {
      const ending = new AbortController()
      const mine = endings.get(caller) ?? new Set<AbortController>()
      mine.add(ending)
      endings.set(caller, mine)
      const answered = host.ask(question, AbortSignal.any([signal, ending.signal])).finally(() => {
        asking.delete(key)
        mine.delete(ending)
        if (mine.size === 0) endings.delete(caller)
      })
      open = { answer: answered, by: signal }
      asking.set(key, open)
    }
    const answer = await open.answer
    // The question went with the read that asked it, which says nothing for a read still waiting: that one asks again.
    if (answer === 'dismissed' && open.by !== signal && open.by.aborted && !signal.aborted) return await allowed(question, signal, byMode)
    // Every read that waited on the answer learns it, but only the first is the one that keeps it.
    if (answer === 'allow') answers.allow(caller, url.origin)
    else if (answer === 'refuse') answers.deny(caller, url.origin)
    else if (answer === 'refuse-all') {
      // Only a site is offered the third answer; for anyone else it is the no for this website.
      if (parsePrincipal(caller)?.kind === 'site') refuseAll(caller)
      else answers.deny(caller, url.origin)
    }
    return answer === 'allow'
  }

  const provider: CodeProvider = {
    id: WEB_FETCH_PROVIDER_ID,
    name: "Orivon's web page reader",
    where: 'this computer',
    codes: [WEB_FETCH_CODE],
    async call (_code, fn, args, context) {
      if (fn !== 'fetchText') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedBy(env, context)
      const { caller } = parties
      const route = host.route(routeOriginOf(parties), parties.sender)
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(msLeft(env, context))])
      const at = env.now()
      const where = parties.sender === undefined ? {} : { sender: parties.sender }
      const byMode = new Set<string>()
      try {
        const page = await readPage(args[0], { ...route, ports: ['443', ...(host.extraPorts?.() ?? [])], allowed: async (url) => await allowed({ caller, url, ...where }, signal, byMode) }, signal)
        record.add({ at, caller, origin: page.origin, outcome: 'read', status: page.answer.status, bytes: page.bytes }, route.road?.())
        return page.answer
      } catch (error) {
        const failure = error instanceof PageFailure ? error : new PageFailure('unavailable', 'unreachable')
        record.add({ at, caller, origin: failure.origin, outcome: failure.outcome, status: undefined, bytes: 0 }, route.road?.())
        throw fail(failure.code, failure.outcome === 'proxy' ? PROXY_WORDS : WORDS[failure.code] ?? 'no provider can answer this call now')
      }
    }
  }
  return {
    provider,
    answers,
    record,
    report: () => ({ answers: answers.counts(), reads: record.summary(), roads: record.roads() }),
    forgetSite (origin) {
      answers.forgetSite(origin)
      record.forgetSite(origin)
    },
    forgetAnswers: () => { answers.forgetAll() },
    forgetReads: (from, to) => { record.forgetBetween(from, to) }
  }
}
