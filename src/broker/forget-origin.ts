// Taking an app away as if the broker had never been asked about it (`Broker.forgetOrigin`): the grants first, through
// the revoke that closes what each authorised, then what the person picked for it, then the registration (a manifest restored from the pin included), the version floor and the site's own code grants (an integration it offers keeps its own). Split out of index.ts,
// which wires it. An integration's principal is forgotten the same way under its own key, and neither takes the other's records: forgetting a principal leaves the site that offers it, and forgetting a site leaves its integrations. A principal's code grants are the code-grant ledger's own (`forgetPrincipal`).

import type { CapabilityKind, Grant } from '../contracts/index.js'
import type { CodeGrantLedger } from './grants/code-grant-ledger.js'
import type { GrantLedger } from './grants/grant-ledger.js'
import type { HandleTable } from './handles/handles.js'
import { errnoOf, fail } from './errors.js'

export interface ForgetOriginDeps {
  readonly canonical: (origin: string) => string
  readonly grants: (origin: string) => Promise<readonly Grant[]>
  readonly revokePersisted: (origin: string, capability: CapabilityKind) => Promise<boolean>
  readonly pickedPaths: (origin: string) => Promise<ReadonlyArray<{ readonly id: string }>>
  readonly revokeUserSelectedPath: (origin: string, pickId: string) => Promise<boolean>
  readonly handleTable: Pick<HandleTable, 'dropOrigin'>
  readonly ledger: Pick<GrantLedger, 'forgetOrigin'>
  readonly codeGrants: Pick<CodeGrantLedger, 'forgetOrigin'>
  /** The manifest a restored app stands on until it registers, which would keep the origin registered. */
  readonly forgetPinnedManifest: (origin: string) => void
  /** Forgets that the origin's files were counted, along with the count the ledger drops. */
  readonly forgetUsage: (origin: string) => void
  readonly grantsChanged: { readonly emit: (origin: string) => void }
}

export function createForgetOrigin (deps: ForgetOriginDeps): (origin: string) => Promise<void> {
  return async (origin) => {
    const key = deps.canonical(origin)
    // One capability at a time: a failure stops here, before anything is forgotten.
    for (const { capability } of await deps.grants(key)) await deps.revokePersisted(key, capability)
    for (const { id } of await deps.pickedPaths(key)) await deps.revokeUserSelectedPath(key, id)
    await deps.handleTable.dropOrigin(key)
    try {
      // The code grants first: a disk that refuses one of the two leaves the registration.
      deps.codeGrants.forgetOrigin(key)
      deps.ledger.forgetOrigin(key)
    } catch (error) {
      console.error('[broker] what is stored for an origin could not be deleted', error)
      throw fail('internal', 'what is stored for this origin could not be deleted', undefined, errnoOf(error))
    }
    deps.forgetPinnedManifest(key)
    deps.forgetUsage(key)
    deps.grantsChanged.emit(key)
  }
}
