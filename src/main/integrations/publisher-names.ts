// The reads of a name a publisher is made of, asked as the browser asks any resolver: `NAMES_OWNER_0_1.owner` and `NAMES_0_1.resolve` through the router, on the route of
// the site's origin, so the first resolver of the name's namespace in the person's order answers (`publisher-reader.ts`). No Electron.
import { tabKindShowing } from '../route/tab-tunnel.js'
import type { ProviderTable, StandardRouter } from '../standards/standard-router.js'
import type { PublisherNames } from './publisher-reader.js'

const OWNER_CODE = 'NAMES_OWNER_0_1'
const RECORDS_CODE = 'NAMES_0_1'
/** The internal caller the browser makes these reads as. */
const CALLER = 'internal:browser'

/**
 * What the person's resolvers say of a name, as the publisher read asks it: in the tunnel the site is read through for the page or tab that asked, else on the site's own route. `hasTunnel` says whether the site has a
 * tunnel of its own, which a call made on its behalf goes through already, so it is given no other: one that would serve two is answered by no provider.
 */
export function publisherNamesOver (standards: { readonly router: Pick<StandardRouter, 'callInternal'>, readonly providers: Pick<ProviderTable, 'providersFor'> }, hasTunnel: (origin: string) => boolean): PublisherNames {
  const ask = async (code: string, fn: string, origin: string, name: string, deadlineMs: number, signal: AbortSignal | undefined): Promise<unknown> => {
    const bounded = AbortSignal.timeout(deadlineMs)
    const tunnel = hasTunnel(origin) ? undefined : tabKindShowing(origin)
    return await standards.router.callInternal(CALLER, code, fn, [name], { onBehalfOf: origin, background: true, ...(tunnel === undefined ? {} : { tunnel }), signal: signal === undefined ? bounded : AbortSignal.any([signal, bounded]) })
  }
  return {
    answersOwner: (namespace) => standards.providers.providersFor(OWNER_CODE, CALLER).some((provider) => provider.keys === undefined || provider.keys.some((key) => key.toLowerCase() === namespace)),
    owner: async (origin, name, deadlineMs, signal) => await ask(OWNER_CODE, 'owner', origin, name, deadlineMs, signal) as Awaited<ReturnType<PublisherNames['owner']>>,
    records: async (origin, name, deadlineMs, signal) => await ask(RECORDS_CODE, 'resolve', origin, name, deadlineMs, signal) as Awaited<ReturnType<PublisherNames['records']>>
  }
}
