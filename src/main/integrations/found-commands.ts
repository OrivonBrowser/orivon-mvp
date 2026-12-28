// What the Integrations page reads and asks of the domains found for a proxy or a tunnel integration: their groups in Name resolution, and the two changes the
// page makes to the record (switch a domain on or off, forget it). The record is read at each ask, since the browser publishes it once it is ready. See README.md.
import { namespaceOf } from '../../protocols/found-domains.js'
import type { FoundState } from '../../protocols/found-domains.js'
import type { FoundDomainsService } from '../route/tunnel-domains-service.js'
import { withFoundDomains } from './found-rows.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { MAX_KEY_LENGTH, isText } from './request-fields.js'
import type { PageList } from './page-rows.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/** What the page uses of the record of found domains. */
export type FoundRecord = Pick<FoundDomainsService, 'list' | 'setState' | 'forget'>

export interface FoundCommands {
  /** `list` with a group for each found domain. */
  readonly withGroups: (list: PageList, entries: readonly IntegrationEntry[]) => PageList
  /** Answers `setFoundState` (`domain`, `state`: on or off) and `forgetFound` (`domain`); any other request: undefined. A domain the record does not hold is `unknown-entry`. */
  readonly handle: (request: { readonly type?: unknown, readonly domain?: unknown, readonly state?: unknown }) => DomainReply | undefined
}

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const isFoundState = (value: unknown): value is FoundState => value === 'on' || value === 'off'

export function foundCommands (service: Pick<IntegrationsService, 'privateSession'>, record: () => FoundRecord | undefined): FoundCommands {
  /** The record and the domain a request names, or the reply that refuses it. */
  const named = (value: unknown): { readonly held: FoundRecord, readonly domain: string } | DomainReply => {
    if (!isText(value, MAX_KEY_LENGTH)) return INVALID
    const held = record()
    if (held === undefined) return { ok: false, reason: 'unavailable' }
    const domain = namespaceOf(value)
    return domain === undefined || !held.list().some((each) => each.domain === domain) ? { ok: false, reason: 'unknown-entry' } : { held, domain }
  }
  return {
    withGroups: (list, entries) => {
      const held = record()
      return held === undefined ? list : withFoundDomains(list, held.list(), entries)
    },
    handle: (request) => {
      if (request.type !== 'setFoundState' && request.type !== 'forgetFound') return undefined
      const { state } = request
      if (request.type === 'setFoundState' && !isFoundState(state)) return INVALID
      const found = named(request.domain)
      if ('ok' in found) return found
      // A private window forgets nothing, as it removes no integration; it switches a domain for itself, as it does a row.
      if (request.type === 'forgetFound') return service.privateSession ? { ok: false, reason: 'private-session' } : found.held.forget(found.domain) ? { ok: true } : { ok: false, reason: 'unknown-entry' }
      found.held.setState(found.domain, state === 'off' ? 'off' : 'on')
      return { ok: true }
    }
  }
}
