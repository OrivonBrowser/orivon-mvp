// The reader behind `orivon.fetch`: one read for a page, hop by hop, in the session a tab with the caller's tunnel choice would load the address in. The address, the session
// and the shown address are chosen by the functions a tab chooses with (`plan.ts`, `answer.ts`); this file only sends and follows what comes back. It adds no cookie, no credential
// and no mark of the shell's own reads. On a name the built-in engine decides the request is held to the public-read fence; a name on the integration path is fenced by its front.
// Electron-free over the functions it is handed (`install-page-fetch.ts` hands the real ones). DESIGN.md says why each choice here is as it is.
import { fail } from '../../broker/errors.js'
import type { PageFetch, PageFetchRequest, PageFetchResult } from '../../broker/transport/control-ctx.js'
import { LIMITS } from '../../contracts/limits.js'
import { FETCH_PARTITION_HEADER, FETCH_SECRET } from '../../loader/fetch/content-root.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { NameDecision } from '../../protocols/name-router.js'
import type { OwnFetch } from '../route/own-requests.js'
import { checkReach } from '../route/public-read/address-fence.js'
import type { ReadRoute } from '../route/public-read/read-route.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { requestPartition } from '../verifier/partition.js'
import { readAnswer } from './answer.js'
import { failureOf, WORDS } from './failure.js'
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
  /** The tunnel choice of the tab showing the web contents `senderId`. */
  readonly choiceOf: (senderId: number) => TabTunnelChoice | undefined
  /** Whether `origin` is an app the person routed through its own proxy or tunnel: its read would leave outside that route. */
  readonly isRouted: (origin: string) => boolean
  /** The session `url` runs in for a tab with `choice`, ready to use (`tabSessionFor`, with no view to wake). */
  readonly sessionFor: (url: string, choice: TabTunnelChoice | undefined) => Session
  /** A request in `session` that answers its front's sign-in, with no cookies and no redirect followed: `createRequestFetch` over the process's `net`. */
  readonly requestIn: (session: Session) => OwnFetch
  /** What the front of `session` decided for `host`, which the verifier's pages are trusted under (`decisionOnSession`). */
  readonly decisionOf: (session: Session, host: string) => NameDecision | undefined
  /** The fence and the checked send for a hop on a name the engine decides (`createReadRoute`). */
  readonly publicRead: (hop: Hop<Session>) => ReadRoute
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

export function createPageFetch<Session> (deps: PageFetchDeps<Session>): PageFetch {
  return async (request: PageFetchRequest): Promise<PageFetchResult> => {
    if (deps.isRouted(request.origin)) throw fail('unavailable', WORDS.routed)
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
      const integration = BUILTIN_ADDRESSES.onIntegrationPath(host)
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
        const response = await deps.requestIn(session)(planned.url, init)
        return { response, host, decision: deps.decisionOf(session, host) }
      }
      const road = deps.publicRead({ session, partition: planned.partition, url })
      const reach = await checkReach(url, road.fence, deps.extraPorts?.() ?? [], url.protocol === 'http:' ? 'http' : 'https')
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
          if (BUILTIN_ADDRESSES.schemeEndpoint(host) === undefined) redirected = true
          planned = planHop(location, planned.url, planDeps)
          continue
        }
        clearTimeout(headTimer)
        const abort = (): void => { end.ended = true; reading.abort() }
        const head = { status: answer.status, statusText: answer.statusText, headers: answer.headers, url: answer.url, redirected: answer.redirected, checked: answer.checked }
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
