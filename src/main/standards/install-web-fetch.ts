// Puts the page reader into this process: the provider that answers `WEB_FETCH_0_1` for the browser itself, the file that keeps the websites the person
// allowed, and the question it asks. A page is requested by the person's own route (`ownFetch`), by a `net.request` in the default session so that a
// tunnel's sign-in is answered and a redirect is handed back to be judged. While the name relay runs, a request that does not leave by a tunnel is made in the
// session pointed at the pinned endpoint, to the address the relay's lookup found and the fence judged (`../route/public-read/pinned-road.ts`). Otherwise the address each
// response came from is read from the session's own report of it (`onResponseStarted` and `onBeforeRedirect`, which carry the server's `ip`) and judged before
// the page is read, and a session whose proxy for the address is on this computer or a local network is refused before the request is made. Called once by
// `install-standards.ts`. Tied to Electron through `net`, `session`, `webContents` and the profile folder.
import { join } from 'node:path'
import { net, session, webContents } from 'electron'
import type { Session } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { exposeWebFetchForTests } from '../dev/dev-web-fetch.js'
import { setWebFetchReader } from '../diagnostics/web-fetch-hook.js'
import { hostRoadCarried } from '../route/host-road.js'
import { ownDirectSession, ownFetch, ownFetchForTab, ownRouteFor, type OwnFetch } from '../route/own-requests.js'
import { createConnectLedger } from '../route/public-read/connection-watch.js'
import { mainPinnedRoad } from '../route/public-read/main-pinned-road.js'
import { fixtureAddress, fixtureConnects, fixtureOpensProxyRoad, fixturePorts } from '../route/public-read/public-read-test-seam.js'
import { createReadRoute } from '../route/public-read/read-route.js'
import { proxyAnswerOf, watchConnections } from '../route/public-read/session-ledger.js'
import { publishWebFetch } from '../registry-web-fetch.js'
import type { SubsystemContext } from '../registry.js'
import { wayOfReadsFor } from '../sessions/page-way.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { BuiltinEnvironment } from './builtin-providers/environment.js'
import { answeredByMode } from '../agent-floor/answered-by-mode.js'
import { answersFile } from './web-fetch/answers-file.js'
import { roadForPage, type PageRoadDeps } from './web-fetch/page-road.js'
import { ALLOW, REFUSE_ALL, readCallerOf, readQuestion } from './web-fetch/read-question.js'
import { createWebFetch, type PersonsAnswer, type ReadQuestion, type WebFetch } from './web-fetch/web-fetch-provider.js'
import type { StandardsService } from './standards-service.js'

const ANSWERS_FILE = 'web-fetch-answers.json'

/** Asks in the tab the call began in, or in the tab in front. Going away unanswered (the call ended, or another answer of the site's ended it) is not a no. */
async function ask (ctx: SubsystemContext, question: ReadQuestion, signal: AbortSignal): Promise<PersonsAnswer> {
  const contents = question.sender === undefined ? undefined : webContents.fromId(question.sender) ?? undefined
  const nameOf = (caller: Principal): string | undefined => ctx.integrations?.entries().find((entry) => entry.principal === caller)?.name
  const caller = readCallerOf(question.caller, nameOf)
  const result = await askQuestion({ contents }, readQuestion(caller, question.url), { signal })
  if (signal.aborted) return 'dismissed'
  if (result.response === ALLOW) return 'allow'
  return result.response === REFUSE_ALL ? 'refuse-all' : 'refuse'
}

/** The sessions a request of the page reader may be made in without a tunnel: the default one, and the one that follows the system's proxy. */
function sessionsOfDirectRequests (): Session[] {
  const direct = ownDirectSession() as Session | undefined
  return direct === undefined || direct === session.defaultSession ? [session.defaultSession] : [session.defaultSession, direct]
}

/** Makes the page reader of this process, adds its provider as one the browser answers itself, and publishes it. */
export function installWebFetch (ctx: SubsystemContext, standards: StandardsService, env: BuiltinEnvironment, profileFolder: string | undefined): WebFetch {
  let made: OwnFetch | undefined
  // The default session is the tunnel's while the whole browser is on one; this is the request used while it is not, and `ownFetch` chooses.
  const ordinary: OwnFetch = async (url, init) => {
    made ??= createRequestFetch({ net, session: session.defaultSession, answer: (_info, callback) => { callback() } })
    return await made(url, init)
  }
  // Listens for the address each response came from only while a read is in flight, since the session's listener sees every request of every page.
  const connections = createConnectLedger({
    attach: () => watchConnections(connections, sessionsOfDirectRequests),
    standsFor: (url) => fixtureConnects(url)
  })
  // The session's own answer for the proxy of an address, once, before a request that leaves by it: undefined when it cannot say.
  const proxyAnswerFor = async (route: ReturnType<typeof ownRouteFor>, url: string): Promise<string | undefined> =>
    await proxyAnswerOf(route === 'direct' ? ownDirectSession() as Session | undefined : session.defaultSession)(url)
  const pinned = mainPinnedRoad(net, (partition) => session.fromPartition(partition))
  const roads: PageRoadDeps = {
    wayOf: wayOfReadsFor,
    routeOf: ownRouteFor,
    sendBy: (routeOrigin) => ownFetch(ordinary, routeOrigin),
    sendIn: (tunnel) => ownFetchForTab(ordinary, tunnel)
  }
  const routeFor = (sender: number | undefined): ReturnType<typeof createReadRoute> => {
    const road = roadForPage(roads, sender)
    return createReadRoute({
      ...road,
      proxyAnswerFor: async (routeOrigin, url) => await proxyAnswerFor(road.routeOf(routeOrigin), url),
      resolveHost: async (name) => fixtureAddress(name) ?? await electronResolveHost(name),
      judgeProxyWith: electronResolveHost,
      ledger: connections,
      openRoad: fixtureOpensProxyRoad,
      pinned,
      namesCarried: hostRoadCarried
    })
  }
  const webFetch = createWebFetch({
    env,
    storage: ctx.privateSession || profileFolder === undefined ? undefined : answersFile(join(profileFolder, ANSWERS_FILE)),
    host: {
      route: (routeOrigin, sender) => routeFor(sender)(routeOrigin),
      extraPorts: fixturePorts,
      ask: async (question, signal) => await ask(ctx, question, signal),
      answeredByMode
    }
  })
  standards.providers.add(webFetch.provider, { core: true })
  setWebFetchReader(() => webFetch.report())
  publishWebFetch(ctx, webFetch)
  exposeWebFetchForTests(webFetch)
  return webFetch
}
