// The world a read of `orivon.fetch` is tested in: the real functions a tab loads with (`typedAddress`, `loadTarget`, `partitionForTab`) and the real public-read road, with the network
// stood in for by a script that answers each request and writes down what it was sent. Shared by the specs of `page-fetch.ts`.
import type { PageFetchRequest, PageFetchResult } from '../../../broker/transport/control-ctx.js'
import type { NameDecision } from '../../../protocols/name-router.js'
import { loadTarget } from '../../browsing/load-target.js'
import { typedAddress } from '../../browsing/typed-address.js'
import { createConnectLedger } from '../../route/public-read/connection-watch.js'
import { createPinnedRoad } from '../../route/public-read/pinned-road.js'
import { createReadRoute } from '../../route/public-read/read-route.js'
import { ownRouteFor } from '../../route/own-requests.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { partitionForTab } from '../../shell/tab-partition.js'
import { createPageFetch } from '../page-fetch.js'
import type { PageFetchDeps } from '../page-fetch.js'
import { sessionRoute } from '../session-route.js'

export const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
export const PUBLIC = '93.184.216.34'
export const CALLER = 'https://app.example'
export const TOP = 'https://top.example/page'

export interface FakeSession { readonly partition: string | undefined }
export interface Sent { readonly url: string, readonly init: RequestInit, readonly partition: string | undefined, readonly road: 'front' | 'public-read' }
export type Script = (url: string, init: RequestInit, sent: Sent) => Response | Promise<Response>

/** A head that never arrives until the read is ended: what a server that has not answered looks like. */
export const silent: Script = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true }) })
export const page = (body = 'the page', init: ResponseInit = {}): Response => new Response(body, { status: 200, headers: { 'content-type': 'text/plain' }, ...init })
export const redirectTo = (location: string, status = 302): Response => new Response(null, { status, headers: { location } })

export interface World {
  readonly sent: Sent[]
  readonly roads: string[]
  readonly pageFetch: (request?: Partial<PageFetchRequest>) => Promise<PageFetchResult>
  /** What each name resolves to for the fence of the public-read road; a name not here does not resolve. */
  readonly names: Record<string, string[]>
  /** What the fence's request is reported to have connected to, by address, until set. */
  reported: string
  proxy: string | undefined
  routed: boolean
  decision: NameDecision | undefined
  choice: TabTunnelChoice | undefined
  extraPorts: string[]
  /** Names whose lookup never answers. */
  readonly hanging: Set<string>
  /** The sessions, by partition, that leave by a tunnel for a reason of their own (an installed app routed through its own front). */
  readonly tunnelled: Set<string | undefined>
  /** The sessions, by partition, of an installed app that is routed and not pointed at its front: a request there would leave as the system does. */
  readonly unpointed: Set<string | undefined>
  /** The hosts the front was asked to decide before each request, in order. */
  readonly decided: string[]
}

export function world (script: Script, options: Partial<Pick<PageFetchDeps<FakeSession>, 'headMs' | 'bodyIdleMs' | 'readerCounts'>> = {}): World {
  const sent: Sent[] = []
  const roads: string[] = []
  const state = { reported: PUBLIC, proxy: undefined as string | undefined, routed: false, decision: 'content' as NameDecision | undefined, choice: undefined as TabTunnelChoice | undefined, extraPorts: [] as string[] }
  const names: Record<string, string[]> = { 'example.com': [PUBLIC], 'other.example': [PUBLIC], 'tunnelled.example': [PUBLIC] }
  const hanging = new Set<string>()
  const tunnelled = new Set<string | undefined>()
  const unpointed = new Set<string | undefined>()
  const decided: string[] = []
  const record = (url: string, init: RequestInit, session: FakeSession, road: Sent['road']): Sent => {
    const entry = { url, init, partition: session.partition, road }
    sent.push(entry)
    return entry
  }
  const deps: PageFetchDeps<FakeSession> = {
    planFor: (choice) => ({ typedAddress, loadTarget, partitionForTab, gateway: undefined, choice, extraPorts: () => state.extraPorts }),
    choiceOf: () => state.choice,
    hasOwnRoute: () => state.routed,
    sessionFor: (url, choice) => ({ partition: partitionForTab(url, choice) }),
    offItsRoute: ({ partition }) => unpointed.has(partition),
    requestIn: (session) => async (url, init) => await script(url, init ?? {}, record(url, init ?? {}, session, 'front')),
    decisionOf: () => state.decision,
    decideBeforeSend: async (_session, host) => { decided.push(host); return state.decision },
    publicRead: ({ session, partition, url }) => {
      roads.push(url.href)
      const ledger = createConnectLedger({ waitMs: 10 })
      return createReadRoute({
        routeOf: () => sessionRoute(partition, ownRouteFor, () => tunnelled.has(partition)),
        sendBy: () => async (target, init) => {
          const entry = record(target, init ?? {}, session, 'public-read')
          ledger.reached(target, state.reported)
          return await script(target, init ?? {}, entry)
        },
        proxyAnswerFor: async () => state.proxy,
        resolveHost: async (name) => {
          if (hanging.has(name)) return await new Promise<never>(() => {})
          const found = names[name]
          if (found === undefined) throw new Error('no such name')
          return found
        },
        judgeProxyWith: async () => [PUBLIC],
        ledger,
        openRoad: () => false,
        pinned: createPinnedRoad({ lookup: () => undefined, endpoint: () => undefined, through: async () => { throw new Error('the relay is not running') } })
      })(undefined, url.protocol === 'http:' ? 'http' : 'https')
    },
    // A reader's word counts unless a test says otherwise: the rating of a reader is what `page-fetch-reader.test.ts` varies.
    readerCounts: async () => true,
    extraPorts: () => state.extraPorts,
    ...options
  }
  const read = createPageFetch(deps)
  const built = {
    sent, roads, names, hanging, tunnelled, unpointed, decided,
    pageFetch: async (request: Partial<PageFetchRequest> = {}) => await read({ origin: CALLER, senderId: 7, topUrl: TOP, input: 'example.com', signal: new AbortController().signal, ...request })
  }
  return Object.defineProperties(built, {
    reported: { get: () => state.reported, set: (value: string) => { state.reported = value } },
    proxy: { get: () => state.proxy, set: (value: string | undefined) => { state.proxy = value } },
    routed: { get: () => state.routed, set: (value: boolean) => { state.routed = value } },
    decision: { get: () => state.decision, set: (value: NameDecision | undefined) => { state.decision = value } },
    choice: { get: () => state.choice, set: (value: TabTunnelChoice | undefined) => { state.choice = value } },
    extraPorts: { get: () => state.extraPorts, set: (value: string[]) => { state.extraPorts = value } }
  }) as World
}

/** The text of a body, read to its end. */
export async function text (body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (body === null) return '<no body>'
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  for (;;) {
    const step = await reader.read()
    if (step.done) break
    chunks.push(step.value)
  }
  return Buffer.concat(chunks).toString()
}

/** What the read rejected with, as code and platform code. */
export async function rejection (read: Promise<PageFetchResult>): Promise<{ code?: string, platformCode?: string }> {
  try {
    await read
  } catch (error) {
    const failure = error as { code?: string, platformCode?: string }
    return { ...(failure.code === undefined ? {} : { code: failure.code }), ...(failure.platformCode === undefined ? {} : { platformCode: failure.platformCode }) }
  }
  return { code: '<answered>' }
}

