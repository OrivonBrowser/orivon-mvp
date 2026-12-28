// The pinned road as the main process makes it: the name relay's lookup and endpoint, and a request in the session pointed at that endpoint, which answers the endpoint's own
// sign-in and no other. The page reader and `orivon.fetch` each take one, so a read of either leaves the same way while the relay runs. Tied to Electron through the `net` and the
// session maker it is handed; `electron` is imported for types.
import type { Net, Session } from 'electron'
import { createRequestFetch } from '../../../loader/electron/request-fetch.js'
import { answerChallengeOnly } from '../lookup-session.js'
import { pinnedCredentials, relayLookup, sharedPinnedEndpoint } from '../name-relay/pinned-endpoint.js'
import { sessionThrough } from '../name-relay/pinned-session.js'
import { createPinnedRoad } from './pinned-road.js'
import type { PinnedRoad } from './pinned-road.js'

/** The road a read leaves by while the relay runs, its requests made with `net` in the session `fromPartition` gives for the endpoint's own. */
export function mainPinnedRoad (net: Pick<Net, 'request'>, fromPartition: (partition: string) => Session): PinnedRoad {
  return createPinnedRoad({
    lookup: relayLookup,
    endpoint: sharedPinnedEndpoint,
    through: async (endpoint) => createRequestFetch({ net, session: await sessionThrough(endpoint, fromPartition), answer: answerChallengeOnly(() => pinnedCredentials) })
  })
}
