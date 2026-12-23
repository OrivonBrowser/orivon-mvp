// Puts the reader behind `orivon.fetch` into this process and publishes it: the real functions a tab loads an address with (`typedAddress`, `loadTarget`, `partitionForTab`, `tabSessionFor`),
// a request in the session each hop runs in (`createRequestFetch`, which answers the front's sign-in and sends no cookie), and, for a name the built-in engine decides, the public-read
// fence of the page reader (the road, the lookup and the check of the address each response came from), watched on that hop's own session. Tied to Electron through `net`, `session` and the shell.
import { net, session } from 'electron'
import type { Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { loadTarget } from '../browsing/load-target.js'
import { typedAddress } from '../browsing/typed-address.js'
import { answerRouteChallenge } from '../route/lookup-session.js'
import { ownRouteFor } from '../route/own-requests.js'
import { createConnectLedger } from '../route/public-read/connection-watch.js'
import type { ConnectLedger } from '../route/public-read/connection-watch.js'
import { mainPinnedRoad } from '../route/public-read/main-pinned-road.js'
import { fixtureAddress, fixtureConnects, fixtureOpensProxyRoad, fixturePorts } from '../route/public-read/public-read-test-seam.js'
import { createReadRoute } from '../route/public-read/read-route.js'
import { proxyAnswerOf, watchConnections } from '../route/public-read/session-ledger.js'
import { choiceOfPage, tunnelOfChoice } from '../route/tab-tunnel.js'
import { publishPageFetch } from '../registry-page-fetch.js'
import type { SubsystemContext } from '../registry.js'
import { gatewayRedirectFor } from '../name-gateways/gateway-rule.js'
import type { GatewaySettings } from '../name-gateways/gateway-rule.js'
import { partitionForTab } from '../shell/tab-partition.js'
import { tabSessionFor } from '../shell/tab-session.js'
import { settledDecision } from '../verifier/partition-stamp.js'
import { readerWordCounts } from '../verifier/reader-word.js'
import { protocolRowsOfContext } from '../verifier/protocol-trust.js'
import { sourceLevelOf } from '../verifier/source-level.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import { decisionOnSession } from '../verifier/session-decision.js'
import { hasRouteOfItsOwn, isOffItsRoute, isOutsideTunnelOfPage } from './own-route.js'
import { createPageFetch } from './page-fetch.js'
import { sessionRoute } from './session-route.js'
import type { PageFetch } from '../../broker/transport/control-ctx.js'

/**
 * Makes the reader of this process and publishes it as `ctx.pageFetch`; `settings` is read at each call, for the address bar's gateway rule. `scores` are the person's Web3 Score providers: they
 * rate the reader whose word checked a read's bytes, and a reader rated Level 1 makes no read `checked`.
 */
export function installPageFetch (ctx: SubsystemContext, settings: GatewaySettings, scores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'>): PageFetch {
  const levelFor = sourceLevelOf(ctx, scores, protocolRowsOfContext(ctx))
  const pinned = mainPinnedRoad(net, (partition) => session.fromPartition(partition))
  // Each hop listens for the address its response came from in the hop's own session and only while a read is in flight there: a session's listener sees every request of every page in it.
  const ledgers = new WeakMap<Session, ConnectLedger>()
  const ledgerOf = (target: Session): ConnectLedger => {
    let ledger = ledgers.get(target)
    if (ledger === undefined) {
      const made: ConnectLedger = createConnectLedger({ attach: () => watchConnections(made, () => [target], ['http', 'https']), standsFor: (url) => fixtureConnects(url) })
      ledgers.set(target, made)
      ledger = made
    }
    return ledger
  }
  const requestIn = (target: Session) => createRequestFetch({ net, session: target, answer: answerRouteChallenge })
  const askRouteOf = (asked: Session) => ctx.routes?.controller.askRouteOf(asked)

  const pageFetch = createPageFetch<Session>({
    planFor: (choice) => ({ typedAddress, loadTarget, partitionForTab, gateway: (url) => gatewayRedirectFor(settings, url), choice, extraPorts: fixturePorts }),
    choiceOf: choiceOfPage,
    hasOwnRoute: (origin) => ctx.routes !== undefined && hasRouteOfItsOwn(ctx.routes.hub, origin),
    sessionFor: (url, choice) => tabSessionFor(url, choice, false),
    offItsRoute: ({ session: target, partition, url }, choice) => {
      const pointed = (): boolean => ctx.routes?.controller.tunnelOf(target) !== undefined
      return (ctx.routes !== undefined && isOffItsRoute(ctx.routes.hub, url.origin, pointed)) || isOutsideTunnelOfPage(tunnelOfChoice(choice), partition, url.origin, pointed)
    },
    requestIn,
    decisionOf: (target, host) => decisionOnSession(NAME_ROUTER, askRouteOf, target, host),
    decideBeforeSend: async (target, host) => (await settledDecision(target, askRouteOf, host)).decision,
    publicRead: ({ session: target, partition, url }) => createReadRoute({
      routeOf: () => sessionRoute(partition, ownRouteFor, () => ctx.routes?.controller.tunnelOf(target) !== undefined),
      sendBy: () => requestIn(target),
      proxyAnswerFor: async (_routeOrigin, address) => await proxyAnswerOf(target)(address),
      resolveHost: async (name) => fixtureAddress(name) ?? await electronResolveHost(name),
      judgeProxyWith: electronResolveHost,
      ledger: ledgerOf(target),
      openRoad: fixtureOpensProxyRoad,
      pinned
    })(undefined, url.protocol === 'http:' ? 'http' : 'https'),
    readerCounts: async (row) => await readerWordCounts(row, levelFor),
    extraPorts: fixturePorts
  })
  publishPageFetch(ctx, pageFetch)
  return pageFetch
}
