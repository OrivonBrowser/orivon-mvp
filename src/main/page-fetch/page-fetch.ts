// The reader behind `orivon.fetch`: one read for a page, hop by hop, in the session a tab with the caller's tunnel choice would load the address in. The address, the session
// and the shown address are chosen by the functions a tab chooses with (`plan.ts`, `answer.ts`); this file only sends and follows what comes back. It adds no cookie, no credential
// and no mark of the shell's own reads. On a name the built-in engine decides the request is held to the public-read fence; a name on the integration path is fenced by its front.
// Electron-free over the functions it is handed (`install-page-fetch.ts` hands the real ones). DESIGN.md says why each choice here is as it is.
import { fail } from '../../broker/errors.js'
import type { PageFetch, PageFetchRequest, PageFetchResult } from '../../broker/transport/control-ctx.js'
import { LIMITS } from '../../contracts/limits.js'
import { raceAbort } from '../../loader/fetch/budget.js'
import { FETCH_PARTITION_HEADER, FETCH_SECRET } from '../../loader/fetch/content-root.js'
import { ADDRESSES } from '../../protocols/address.js'
import type { NameDecision } from '../../protocols/name-router.js'
import type { OwnFetch } from '../route/own-requests.js'
import { checkReach } from '../route/public-read/address-fence.js'
import type { ReadRoute } from '../route/public-read/read-route.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { requestPartition } from '../verifier/partition.js'
import { readAnswer } from './answer.js'
import { failureOf, isFrontRefusal, WORDS } from './failure.js'
import { planFetch, planHop } from './plan.js'
import type { PlanDeps, Planned } from './plan.js'
import { guardedBody } from './read-body.js'

/** Chromium's own limit for the redirects of a tab. */
export const MAX_REDIRECTS = 20

const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])

/** One hop of a read, as the public-read road is asked for it. `session` is opaque here: the installer made it with `tabSessionFor`. */
export interface Hop<Session> {
  readonly session: Session
  readonly partition: string | undefined
  readonly url: URL
}

export interface PageFetchDeps<Session> {
  /** What a read is planned with for a tab with `choice`: the real `typedAddress`, `loadTarget` and `partitionForTab`, and the address bar's gateway rule as it stands now. */
  readonly planFor: (choice: TabTunnelChoice | undefined) => PlanDeps
  /** What a read for the page in the web contents `senderId` follows: the tunnel the page runs in, else the choice of its tab (`choiceOfPage`). */
  readonly choiceOf: (senderId: number) => TabTunnelChoice | undefined
  /** Whether `origin` has a route of its own (an app that is routed, a website with a tunnel entry of its own: `own-route.ts`): its read would leave outside that route. */
  readonly hasOwnRoute: (origin: string) => boolean
  /** Whether the session of `hop` is an installed app's that is routed and not pointed at its front (`isOffItsRoute`): a request there would leave outside the app's route, so none is sent; or whether it is outside the tunnel of the page that asks, whose `choice` is given (`isOutsideTunnelOfPage`). */
  readonly offItsRoute: (hop: Hop<Session>, choice: TabTunnelChoice | undefined) => boolean
  /** The session `url` runs in for a tab with `choice`, ready to use (`tabSessionFor`, with no view to wake). */
  readonly sessionFor: (url: string, choice: TabTunnelChoice | undefined) => Session
  /** A request in `session` that answers its front's sign-in, with no cookies and no redirect followed: `createRequestFetch` over the process's `net`. */
  readonly requestIn: (session: Session) => OwnFetch
  /** What the front of `session` decided for `host` now, which the verifier's pages are trusted under (`decisionOnSession`). */
  readonly decisionOf: (session: Session, host: string) => NameDecision | undefined
  /** What the front of `session` decided for `host` before a request is sent, after the front has had its turn when none stood: the decision the request stamp sends under (`settledDecision`). */
  readonly decideBeforeSend: (session: Session, host: string) => Promise<NameDecision | undefined>
  /** The fence and the checked send for a hop on a name the engine decides (`createReadRoute`). */
  readonly publicRead: (hop: Hop<Session>) => ReadRoute
  /** Whether the word of the installed reader behind `row`, which the verifier named as the only check of the bytes, counts as that check now: how the person's Web3 Score providers rate it (`readerWordCounts`). Asked on each read. */
  readonly readerCounts: (row: string) => Promise<boolean>
  /** The ports beside the scheme's own the fence lets through: none outside a test build. */
  readonly extraPorts?: () => readonly string[]
  /** For a test: the head deadline and the body's silence, in place of the limits. */
  readonly headMs?: number
  readonly bodyIdleMs?: number
}

/** The mark that names the caller's cache partition on a read the verifier answers: the run's secret, then the partition a subresource of the caller's top frame would get. */
function partitionMark (url: string, request: PageFetchRequest): string | undefined {
  const partition = requestPartition({ url, resourceType: 'xhr', topUrl: request.topUrl ?? request.origin })
  return partition === undefined ? undefined : `${FETCH_SECRET} ${partition}`
}

/** `send` to `url`, a failure of the connection to the host's front told as the fences are: the front refuses a name that leads inside and a name it cannot reach with the same network error. */
async function sendByFront (send: OwnFetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await send(url, init)
  } catch (error) {
    throw isFrontRefusal(error) ? fail('unavailable', WORDS.refused) : error
  }
}

export function createPageFetch<Session> (deps: PageFetchDeps<Session>): PageFetch {
  return async (request: PageFetchRequest): Promise<PageFetchResult> => {
    if (deps.hasOwnRoute(request.origin)) throw fail('unavailable', WORDS.routed)
    const choice = deps.choiceOf(request.senderId)
    const planDeps = deps.planFor(choice)
    // Everything of the read in flight ends on this one signal: the page's own, the head deadline, and the transport's `abort`.
    const reading = new AbortController()
    const end = { timedOut: false, ended: false }
    const pageLeft = (): boolean => end.ended || request.signal.aborted
    const onPageSignal = (): void => { reading.abort() }
    request.signal.addEventListener('abort', onPageSignal, { once: true })
    if (request.signal.aborted) reading.abort()
    const release = (): void => { request.signal.removeEventListener('abort', onPageSignal) }
    const headTimer = setTimeout(() => { end.timedOut = true; reading.abort() }, deps.headMs ?? LIMITS.fetchHeadMs)

    /** The answer to one hop of `planned`, read once. */
    async function hop (planned: Extract<Planned, { kind: 'go' }>): Promise<{ response: Response, host: string, decision: NameDecision | undefined }> {
      const url = new URL(planned.url)
      const host = url.hostname
      const session = deps.sessionFor(planned.url, choice)
      if (deps.offItsRoute({ session, partition: planned.partition, url }, choice)) throw fail('unavailable', WORDS.refused)
      const integration = ADDRESSES.onIntegrationPath(host)
      const headers: Record<string, string> = {}
      if (request.range !== undefined) headers.range = request.range
      // The verifier files what it answers under the partition of the page that asked, as it does for a subresource of that page. Only the https request of a name it answers carries the mark: the request stamp removes it from every other.
      if (integration && url.protocol === 'https:') {
        const mark = partitionMark(planned.url, request)
        if (mark === undefined) throw fail('unavailable', WORDS.refused)
        headers[FETCH_PARTITION_HEADER] = mark
      }
      const init: RequestInit = { method: request.method ?? 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', headers, signal: reading.signal }
      if (integration) {
        // The marks of the verifier count only when the host was decided `content` both when the stamp sent the request and now: a front that decided otherwise in between made the answer a third party's.
        if (reading.signal.aborted) throw new Error('the read was ended')
        const sentUnder = await raceAbort(deps.decideBeforeSend(session, host), reading.signal, () => new Error('the read was ended'))
        const response = await sendByFront(deps.requestIn(session), planned.url, init)
        const now = deps.decisionOf(session, host)
        return { response, host, decision: sentUnder === now ? now : undefined }
      }
      const road = deps.publicRead({ session, partition: planned.partition, url })
      const reach = await checkReach(url, road.fence, deps.extraPorts?.() ?? [], url.protocol === 'http:' ? 'http' : 'https', reading.signal)
      // A lookup the read's end cut short is the read's own end, which `failureOf` words from how it ended, not a refusal of the address.
      if (!reach.ok && reading.signal.aborted) throw new Error('the read was ended')
      if (!reach.ok) throw fail('unavailable', WORDS.refused)
      return { response: await road.send(planned.url, init), host, decision: undefined }
    }

    try {
      let planned = planFetch(request.input, planDeps)
      let redirected = false
      for (let followed = 0; ; followed++) {
        if (planned.kind === 'invalid') throw fail('invalid', 'the address is not one a read takes')
        if (planned.kind === 'unavailable') throw fail('unavailable', WORDS.refused)
        const { response, host, decision } = await hop(planned)
        const answer = readAnswer({ status: response.status, statusText: response.statusText, headers: response.headers, url: planned.url, redirected, method: request.method ?? 'GET' }, decision)
        // A page of the verifier's own is the answer even when it is sent with a redirect's status. After a redirect the text of the address is a server's, not the page's, so a refusal for a name that is not valid is no fault of the page's.
        if (answer.kind === 'refused') {
          await response.body?.cancel().catch(() => undefined)
          throw fail(redirected && answer.code === 'invalid' ? 'unavailable' : answer.code, WORDS.refused, undefined, answer.platformCode)
        }
        const location = response.headers.get('location')
        if (REDIRECTS.has(answer.status) && location !== null && location !== '') {
          await response.body?.cancel().catch(() => undefined)
          if (followed >= MAX_REDIRECTS) throw fail('unavailable', WORDS.redirects)
          // A scheme endpoint only rewrites an address into the form the scheme is served at: that is no redirect of the content's.
          if (ADDRESSES.schemeEndpoint(host) === undefined) redirected = true
          planned = planHop(location, planned.url, planDeps)
          continue
        }
        // A reader's word is the check only while no provider rates that reader Level 1; a failure of the question ends the read as any other step of it does.
        const checked = answer.checked && answer.checkedBy !== undefined
          ? await raceAbort(deps.readerCounts(answer.checkedBy), reading.signal, () => new Error('the read was ended'))
          : answer.checked
        clearTimeout(headTimer)
        const abort = (): void => { end.ended = true; reading.abort() }
        const head = { status: answer.status, statusText: answer.statusText, headers: answer.headers, url: answer.url, redirected: answer.redirected, checked }
        if (!answer.hasBody || response.body === null) {
          await response.body?.cancel().catch(() => undefined)
          release()
          return { head, body: null, abort }
        }
        const body = guardedBody(response.body, { idleMs: deps.bodyIdleMs ?? LIMITS.fetchBodyIdleMs, signal: reading.signal, pageLeft, stop: () => { reading.abort() }, done: release })
        return { head, body, abort }
      }
    } catch (error) {
      clearTimeout(headTimer)
      release()
      throw failureOf(error, { timedOut: end.timedOut, pageLeft: pageLeft() })
    }
  }
}
