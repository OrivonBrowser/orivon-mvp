// Where a name the person gave leads, judged each time it is about to be used: a name that resolves to this computer or a network behind it is
// refused, so a name cannot do what only an address typed as numbers may (T12). The lookup is the one the request will use; through a tunnel the far
// end resolves the name and none is looked up here. An address typed as numbers needs no lookup.

import { checkReach } from '../../../../../main/route/public-read/address-fence.js'
import type { FenceHost } from '../../../../../protocols/verifier-host/url-fence.js'
import type { NodeAddress } from './address.js'

export type ReachRefusalKind = 'inside' | 'unresolved'

/** Why the address of `address` may not be requested now, or undefined when it may. */
export async function reachRefusal (address: NodeAddress & { ok: true }, host: FenceHost): Promise<ReachRefusalKind | undefined> {
  if (address.road === 'local') return undefined
  const checked = await checkReach(new URL(address.url), host, address.port === '' ? [] : [address.port])
  return checked.ok ? undefined : checked.refusal
}
