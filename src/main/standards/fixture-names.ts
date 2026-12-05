// Test builds only: a stand-in for the names a suite maps (`ORIVON_TEST_ETH_FIXTURES`). For each namespace of the map, a provider answers the names the map holds in that namespace, in place of the last row of
// the person's order that serves it: a row above that one answers first, a row below it is never asked for a name the map holds, and while the code has other rows a namespace none of them serves stands for nothing.
// So the name's records, the account it is paid to and the account that controls it are what the map says, and the person's order is never changed. A name the map lacks is answered `unavailable`, and the router
// goes on to the rows. The records are what a load of the name reads (the host's fixture seam, which takes the same turn in `../../protocols/verifier-host/name-chains.ts`), so a site's lookup and a load agree.
// Gated on the same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the names below in the output.

import { fail } from '../../broker/errors.js'
import { fixtureOwnerOf, fixtureRecipientOf } from '../../protocols/verifier-host/fixture-resolver.js'
import { ethTestSeam } from '../verifier/test-seam.js'
import type { EthFixtures } from '../verifier/test-seam.js'
import { codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost } from './builtin-providers/environment.js'
import type { BuiltinEnvironment, BuiltinVerifier } from './builtin-providers/environment.js'
import { namespaceOf } from './call-rules.js'
import type { CodeProvider } from './standard-router.js'
import type { InPlaceOf } from './standards-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The id of the provider that stands for the names a suite maps in one namespace: this, then the namespace. */
export const FIXTURE_NAMES_ID = 'orivon-dev-fixture-names'

/** The turn of a namespace's names: the last row of the person's order that serves the namespace, where an ordinary build's last resolver of it would end the call. */
export const lastRowServing = (namespace: string): InPlaceOf => (rows) => rows.findLast((row) => row.keys?.some((key) => key.toLowerCase() === namespace) === true)

/** The provider that answers the names of `fixtures` that end in `namespace`, and no other name: a call about any other is `unavailable`. */
export function createFixtureNamesProvider (fixtures: EthFixtures, verifier: Pick<BuiltinVerifier, 'verifierNameRecords'>, env: BuiltinEnvironment, namespace: string): CodeProvider {
  const own = Object.fromEntries(Object.entries(fixtures).filter(([name]) => namespaceOf(name) === namespace))
  return {
    id: `${FIXTURE_NAMES_ID}${namespace}`,
    name: 'Test names',
    where: 'this computer',
    keys: [namespace],
    codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'],
    async call (code, fn, args, context) {
      const name = args[0]
      const held = typeof name === 'string' ? own[name.toLowerCase()] : undefined
      if (typeof name !== 'string' || held === undefined) throw fail('unavailable', 'no provider can answer this call now')
      if (fn === 'owner' && code === 'NAMES_OWNER_0_1') return { owner: fixtureOwnerOf(held).owner, provenance: { by: 'fixture', proven: true } }
      if (fn === 'payTo' && code === 'NAMES_PAY_0_1') return { recipient: fixtureRecipientOf(held, args[1] as number), provenance: { by: 'fixture', proven: false } }
      if (fn !== 'resolve' || code === 'NAMES_PAY_0_1' || code === 'NAMES_OWNER_0_1') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const reply = await verifier.verifierNameRecords(routeOriginOf(parties) ?? parties.caller, name, msLeft(env, context), context.signal, parties.sender)
      if (!reply.ok) return failedWith(codeFailureCode(reply.failure))
      // NAMES_0_1's record types were fixed before `web3` was one, so a caller of that code is told of no such record.
      const { ownerDefault, records, provenance } = reply
      return {
        ownerDefault: ownerDefault === null ? null : { type: ownerDefault.type, value: ownerDefault.value },
        records: records.filter((record) => code !== 'NAMES_0_1' || record.type !== 'web3').map((record) => ({ type: record.type, value: record.value })),
        provenance: { by: provenance.by, proven: provenance.proven, ...(provenance.block !== undefined && { block: provenance.block }) }
      }
    }
  }
}

/** The stand-ins for the names this run's suite mapped, one for each namespace of the map, with the turn each takes; none in an ordinary build, and in a test build that maps none. */
export function fixtureNamesProviders (verifier: Pick<BuiltinVerifier, 'verifierNameRecords'>, env: BuiltinEnvironment): readonly { readonly provider: CodeProvider, readonly inPlaceOf: InPlaceOf }[] {
  if (!SEAM_ENABLED) return []
  const fixtures = ethTestSeam()?.fixtures ?? {}
  const namespaces = new Set(Object.keys(fixtures).map(namespaceOf).filter((namespace): namespace is string => namespace !== null))
  return [...namespaces].map((namespace) => ({ provider: createFixtureNamesProvider(fixtures, verifier, env, namespace), inPlaceOf: lastRowServing(namespace) }))
}
