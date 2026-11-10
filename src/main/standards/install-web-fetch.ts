// Puts the page reader into this process: the provider that answers `WEB_FETCH_0_1` for the browser itself, the file that keeps the websites the person
// allowed, and the question it asks. A page is requested by the person's own route (`ownFetch`), by a `net.request` in the default session so that a
// tunnel's sign-in is answered and a redirect is handed back to be judged. The address each response came from is read from the session's own report of
// it (`onResponseStarted` and `onBeforeRedirect`, which carry the server's `ip`) and judged before the page is read. A session whose proxy for the address
// is on this computer or a local network is refused before the request is made. Called once by `install-standards.ts`. Tied to Electron through `net`,
// `session`, `webContents` and the profile folder.
import { join } from 'node:path'
import { net, session, webContents } from 'electron'
import type { Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { exposeWebFetchForTests, fixtureAddress, fixtureConnects, fixtureOpensProxyRoad, fixturePorts } from '../dev/dev-web-fetch.js'
import { setWebFetchReader } from '../diagnostics/web-fetch-hook.js'
import { ownDirectSession, ownFetch, ownRouteFor, type OwnFetch } from '../route/own-requests.js'
import { publishWebFetch } from '../registry-web-fetch.js'
import type { SubsystemContext } from '../registry.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { BuiltinEnvironment } from './builtin-providers/environment.js'
import { answersFile } from './web-fetch/answers-file.js'
import { connectionChecked, createConnectLedger } from './web-fetch/connection-watch.js'
import { siteOfCaller } from './web-fetch/fetch-record.js'
import { roadOf, READ_THROUGH_INSIDE_PROXY, type ReadRoad } from './web-fetch/proxy-road.js'
import { ALLOW, readQuestion } from './web-fetch/read-question.js'
import { createWebFetch, type PersonsAnswer, type ReadQuestion, type WebFetch } from './web-fetch/web-fetch-provider.js'
import type { StandardsService } from './standards-service.js'

const ANSWERS_FILE = 'web-fetch-answers.json'

/** Who the question names: the integration's name as its site declared it, and that site. */
function callerOf (ctx: SubsystemContext, { caller }: ReadQuestion): { readonly name: string, readonly site?: string } {
  const name = ctx.integrations?.entries().find((entry) => entry.principal === caller)?.name ?? ''
  const site = siteOfCaller(caller)
  return { name, ...(site === undefined ? {} : { site }) }
}

/** Asks in the tab the call began in, or in the tab in front. Going away unanswered (the call ended) is not a no. */
async function ask (ctx: SubsystemContext, question: ReadQuestion, signal: AbortSignal): Promise<PersonsAnswer> {
  const contents = question.sender === undefined ? undefined : webContents.fromId(question.sender) ?? undefined
  const result = await askQuestion({ contents }, readQuestion(callerOf(ctx, question), question.url), { signal })
  if (signal.aborted) return 'dismissed'
  return result.response === ALLOW ? 'allow' : 'refuse'
}

const WEB_URLS = { urls: ['https://*/*'] }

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
    attach: () => {
      const taken = sessionsOfDirectRequests().flatMap((target) => {
        const owner = webRequestOwnerFor(target)
        return [
          owner.onResponseStarted(WEB_URLS, (url) => connections.watching(url), (details) => { connections.reached(details.url, (details as { ip?: string }).ip) }),
          owner.onBeforeRedirect(WEB_URLS, (url) => connections.watching(url), (details) => { connections.reached(details.url, details.ip) })
        ]
      })
      return () => { for (const handle of taken) handle.remove() }
    },
    standsFor: (url) => fixtureConnects(url)
  })
  /**
   * The road a request for `url` leaves by. Through a tunnel the far end resolves the name and the front is the address connected to, so nothing is judged.
   * Otherwise it is asked of the session the request is made in, once, before the request: a proxy resolves the name itself, so one inside is refused, and
   * a request that cannot be told is judged by its connection as any.
   */
  const roadOfRequest = async (routeOrigin: string | undefined, url: string): Promise<ReadRoad> => {
    const route = ownRouteFor(routeOrigin)
    if (route === 'tunnel') return 'unjudged'
    const target = route === 'direct' ? ownDirectSession() as Session | undefined : session.defaultSession
    if (target === undefined) return 'server'
    let answer: string | undefined
    try {
      answer = await target.resolveProxy(url)
    } catch {
      answer = undefined
    }
    return await roadOf(answer, electronResolveHost, READ_THROUGH_INSIDE_PROXY || fixtureOpensProxyRoad())
  }
  const webFetch = createWebFetch({
    env,
    storage: ctx.privateSession || profileFolder === undefined ? undefined : answersFile(join(profileFolder, ANSWERS_FILE)),
    host: {
      // A name asked through a tunnel is resolved at its far end, so none is looked up here; the check still judges every literal address.
      route: (routeOrigin) => ({
        fence: { resolveHost: async (name) => fixtureAddress(name) ?? await electronResolveHost(name), farEnd: ownRouteFor(routeOrigin) === 'tunnel' },
        send: connectionChecked(ownFetch(ordinary, routeOrigin), { ledger: connections, road: async (url) => await roadOfRequest(routeOrigin, url) })
      }),
      extraPorts: fixturePorts,
      ask: async (question, signal) => await ask(ctx, question, signal)
    }
  })
  standards.providers.add(webFetch.provider, { core: true })
  setWebFetchReader(() => webFetch.report())
  publishWebFetch(ctx, webFetch)
  exposeWebFetchForTests(webFetch)
  return webFetch
}
