// orivon.fetch's broker half: the `fetch` grant check, the count of reads one origin has open, and the handle that lets
// a withdrawn grant end a body. The read itself runs in src/main/page-fetch/, which this layer never touches, and the
// transport (../transport/dispatch/fetch.ts) calls it only once these checks have passed.
//
// A read holds a place from the call, so a head that is slow to arrive still counts; its body is filed as a handle of
// kind 'fetch' under the grant the read started under, so the table's revocation cascade reaches it as it reaches a socket.

import type { Grant } from '../../contracts/index.js'
import { fail } from '../errors.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { DestroyResource } from '../handles/handle-contracts.js'
import type { HandleTable } from '../handles/handles.js'
import type { BrokerFetchMethods, FetchSlot } from '../presence-grant-contracts.js'

export interface FetchCapabilityOptions {
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  /** Origin normalisation plus the malformed-origin 'internal' throw: ../index.ts's own `canonical`. */
  readonly canonical: (origin: string) => string
  /** `LIMITS`, or a smaller number for a test that means to reach the limit. */
  readonly limits: { readonly concurrentFetches: number }
}

function logStopFailure (error: unknown): void {
  console.error('[broker] stopping a refused fetch body failed:', error)
}

export function createFetchCapability ({ handleTable, ledger, canonical, limits }: FetchCapabilityOptions): BrokerFetchMethods {
  /** Places held, by canonical origin; a key is dropped at zero so an origin that stopped reading holds nothing here. */
  const open = new Map<string, number>()

  function grantOf (key: string): Grant {
    const grant = ledger.currentGrant(key, 'fetch')
    // A denial carries no reason an app could use to probe the boundary.
    if (grant === undefined) throw fail('denied', 'fetch is not granted to this origin')
    return grant
  }

  return {
    requireFetchGrant (origin) {
      grantOf(canonical(origin))
    },

    acquire (origin) {
      const key = canonical(origin)
      const grant = grantOf(key)
      const held = open.get(key) ?? 0
      if (held >= limits.concurrentFetches) throw fail('limit', `origin has ${String(limits.concurrentFetches)} reads open`)
      open.set(key, held + 1)

      let freed = false
      let attached = false
      function free (): void {
        if (freed) return
        freed = true
        const remaining = (open.get(key) ?? 1) - 1
        if (remaining > 0) open.set(key, remaining)
        else open.delete(key)
      }
      /** A body the caller already opened is stopped, as the handle table stops one it refuses, before the fault is thrown. */
      function refuse (destroy: DestroyResource, message: string): never {
        try {
          const stopped = destroy('failed')
          if (stopped instanceof Promise) void stopped.catch(logStopFailure)
        } catch (error) {
          logStopFailure(error)
        }
        throw fail('internal', message)
      }

      let handleId: string | undefined
      const slot: FetchSlot = {
        attach (destroy) {
          if (freed) return refuse(destroy, 'this fetch slot was released')
          if (attached) return refuse(destroy, 'this fetch slot already holds a body')
          attached = true
          handleId = handleTable.acquire({
            origin: key,
            kind: 'fetch',
            authorisedBy: { by: 'grant', grantId: grant.id },
            // Frees the place first, so a revoke or a session end that never reaches `release()` frees it too.
            destroy: async (reason) => {
              free()
              await destroy(reason)
            }
          }).id
        },
        async run (work, abandon) {
          if (freed) throw fail('internal', 'this fetch slot was released')
          return await handleTable.run(key, { on: 'grant', grantId: grant.id }, work, abandon)
        },
        release () {
          const id = handleId
          free()
          if (id === undefined) return
          handleId = undefined
          void handleTable.release(key, id).catch((error: unknown) => { console.error('[broker] releasing a fetch handle failed:', error) })
        }
      }
      return slot
    }
  }
}
