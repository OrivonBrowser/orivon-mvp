// The pace of the route this hidden page runs on: a copy of the page on a tunnel, and the package's own page while nodes follow one, is told its route through the values its host is lent (`../../../main/integration-host/route-instances.ts`),
// and every wait of its light clients and their checkpoint fetches is stretched for it (`light-client/pace.ts`). Pure: the fetch is handed in.
import { OFFER_VALUES, ROUTE_VALUE } from '../../../integrations/host-offer-wire.js'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../../protocols/route-pace.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import type { ValuesFetch } from './held.js'

/** The tunnel's pace for a page told it is on one, else the direct connection's, which is also what a page told nothing gets. Never rejects. */
export async function routePaceOf (ask: ValuesFetch): Promise<RoutePace> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status !== 200) return DIRECT_ROUTE
    const { values } = (await answer.json() ?? {}) as { values?: Record<string, unknown> }
    return typeof values?.[ROUTE_VALUE] === 'string' ? new RouteMeter(TUNNEL_PROFILE) : DIRECT_ROUTE
  } catch {
    return DIRECT_ROUTE
  }
}
