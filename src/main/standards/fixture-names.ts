// Test builds only: a stand-in for the names a suite maps (`ORIVON_TEST_ETH_FIXTURES`). For a name its map holds, the router asks it before every row of the names codes, so the
// name's records, the account it is paid to and the account that controls it are answered whatever name resolvers the person has; for any other name it says it cannot answer, and the
// router goes on to the rows. The records are what a load of the name reads (the host's fixture seam), so a site's lookup and a load agree. Gated on the same compiled-in flag as the
// developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the names below in the output.

import { fail } from '../../broker/errors.js'
import { fixtureOwnerOf, fixtureRecipientOf } from '../../protocols/verifier-host/fixture-resolver.js'
import { ethTestSeam } from '../verifier/test-seam.js'
import type { EthFixtures } from '../verifier/test-seam.js'
import { codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost } from './builtin-providers/environment.js'
import type { BuiltinEnvironment, BuiltinVerifier } from './builtin-providers/environment.js'
import type { CodeProvider } from './standard-router.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The id of the one provider that stands for every name a suite maps. */
export const FIXTURE_NAMES_ID = 'orivon-dev-fixture-names'

/** The provider that answers the names of `fixtures`, and no other name: a call about any other is `unavailable`. */
export function createFixtureNamesProvider (fixtures: EthFixtures, verifier: Pick<BuiltinVerifier, 'verifierNameRecords'>, env: BuiltinEnvironment): CodeProvider {
  return {
    id: FIXTURE_NAMES_ID,
    name: 'Test names',
    where: 'this computer',
    codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'],
    async call (code, fn, args, context) {
      const name = args[0]
      const held = typeof name === 'string' ? fixtures[name.toLowerCase()] : undefined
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

/** The stand-in for the names this run's suite mapped; undefined in an ordinary build, and in a test build that maps none. */
export function fixtureNamesProvider (verifier: Pick<BuiltinVerifier, 'verifierNameRecords'>, env: BuiltinEnvironment): CodeProvider | undefined {
  if (!SEAM_ENABLED) return undefined
  const fixtures = ethTestSeam()?.fixtures
  return fixtures === undefined || Object.keys(fixtures).length === 0 ? undefined : createFixtureNamesProvider(fixtures, verifier, env)
}
