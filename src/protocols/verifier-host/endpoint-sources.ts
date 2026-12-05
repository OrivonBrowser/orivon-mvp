// The load-order rows installed integrations brought that are loaded by asking a server: one verifying gatherer for each, the same gatherer
// the Swarm row uses, pointed at the one origin the declaration names. A source that names content of a network a protocol integration serves is read by the integration that declares it reads such sources (`ProtocolIntegration.readsEndpoints`), not here. Rationale: README.md's Design notes.

import { BUILTIN_ROW_IDS, isRowId } from '../resolution/load-order.js'
import { endpointOrigin } from './endpoint-fence.js'
import { MAX_ENDPOINT_SOURCES, MAX_ENDPOINT_SOURCE_NAME } from './protocol.js'
import type { EndpointSource } from './protocol.js'

/** The sources the host may build a row from: shaped as `EndpointSource` says, on a built-in row's id never, each row once (the first), at most `MAX_ENDPOINT_SOURCES`, the name cut to what a row shows. */
export function acceptedEndpointSources (sources: readonly EndpointSource[] | undefined): EndpointSource[] {
  const accepted: EndpointSource[] = []
  const seen = new Set<string>()
  for (const source of sources ?? []) {
    if (accepted.length >= MAX_ENDPOINT_SOURCES) break
    if (typeof source !== 'object' || source === null) continue
    const { row, record, endpoint, name } = source
    if (!isRowId(row) || (BUILTIN_ROW_IDS as readonly string[]).includes(row) || seen.has(row)) continue
    if (record !== 'bzz') continue
    const origin = endpointOrigin(endpoint)
    if (origin === undefined) continue
    seen.add(row)
    accepted.push({ row, record, endpoint: origin, name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, MAX_ENDPOINT_SOURCE_NAME) : new URL(origin).host })
  }
  return accepted
}
