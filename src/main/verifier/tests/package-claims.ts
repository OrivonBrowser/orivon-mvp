// The schemes of a package's protocol integration, claimed in the browser's address table the way a running browser claims them: its rows in a registry, followed by
// `claimSchemesFrom`. For the specs of whatever reads a typed or linked address of such a scheme, since no scheme but a descriptor's is known to the table until a row claims it.
import type { ProtocolIntegration } from '../../../contracts/index.js'
import { installed, seeded } from '../../../integrations/tests/fixtures.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { claimSchemesFrom } from '../scheme-claims.js'

/** A protocol integration of a made-up scheme: for the specs that need a scheme no package serves, claimed with the packages' own in `claimPackageSchemes`. */
export const fixtureProtocol = (scheme: string): ProtocolIntegration => ({ type: 'protocol', id: scheme, name: 'Fixture', schemes: [scheme] })

/** Claims every scheme the `declarations` serve, from one registry holding their rows, and returns how to take the claims back. */
export function claimPackageSchemes (...declarations: readonly ProtocolIntegration[]): () => void {
  const entries = seeded(...declarations.flatMap((declaration) => declaration.schemes.map((scheme) => installed(declaration, scheme))))
  const following = claimSchemesFrom([{ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} }])
  return () => {
    following.stop()
    BUILTIN_ADDRESSES.claimSchemes([])
  }
}
