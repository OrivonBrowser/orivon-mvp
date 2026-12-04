// Who the net path serves as an integration: the principal main built for it, the grant its sockets live under, and the
// revocation that ends them. Connect and lookup keep this path until the ledger carries an integration's network grants; every
// other capability reads the ledger for the principal as for a site (README.md, Design notes).

import type { GrantId } from '../../contracts/index.js'
import { fail } from '../errors.js'
import type { HandleTable } from '../handles/handles.js'
import { principalKey } from '../policy/principal.js'

const PRINCIPAL_PREFIX = 'integration:'

export interface EgressCaller {
  /** The principal itself: the key of its handle table, its route and its isolation identity. */
  readonly key: string
  /** The grant its sockets and in-flight calls are filed under now; a revocation moves it on. */
  readonly grantId: GrantId
  /** The `host:port` names it is held to, read for this call; undefined when its reach is its type's (`IntegrationEgress.servers`). */
  readonly servers: readonly string[] | undefined
}

export interface EgressCallers {
  /**
   * The integration `origin` names, or undefined when it names a site (the caller then keys on the broker's own `canonical`).
   * Throws `internal` for a string that starts like a principal and is not one, and `denied` when the integration holds no
   * network grant. The string is never read from a frame: the transport refuses a frame that spells a principal.
   */
  callerOf: (origin: string) => EgressCaller | undefined
  /** Ends every socket and call in flight of the integrations `match` accepts, or of all that ever connected, with `revoked`. A later connect starts afresh. */
  revoke: (match?: (principal: string) => boolean) => Promise<void>
}

export function createEgressCallers (handleTable: Pick<HandleTable, 'revoke'>, holds: (principal: string) => boolean, servers: (principal: string) => readonly string[] | undefined = () => undefined): EgressCallers {
  /** How often each principal's sockets were revoked: a grant id is spent once revoked, so the next connect files under a new one. */
  const epochs = new Map<string, number>()
  const grantOf = (key: string): GrantId => `egress#${String(epochs.get(key) ?? 0)}`

  return {
    callerOf: (origin) => {
      if (typeof origin !== 'string' || !origin.startsWith(PRINCIPAL_PREFIX)) return undefined
      const key = principalKey(origin)
      if (key === null) throw fail('internal', 'broker method called with a string that is not an origin')
      if (!holds(key)) throw fail('denied', 'this integration holds no network grant')
      if (!epochs.has(key)) epochs.set(key, 0)
      return { key, grantId: grantOf(key), servers: servers(key) }
    },
    revoke: async (match = () => true) => {
      const ended: Array<Promise<void>> = []
      for (const key of [...epochs.keys()]) {
        if (!match(key)) continue
        const spent = grantOf(key)
        epochs.set(key, (epochs.get(key) ?? 0) + 1)
        ended.push(handleTable.revoke(key, spent))
      }
      await Promise.all(ended)
    }
  }
}
