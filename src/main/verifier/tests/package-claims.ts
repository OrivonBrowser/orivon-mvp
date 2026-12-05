// The schemes of a package's protocol integration, claimed in the browser's address table the way a running browser claims them: its rows in a registry, followed by
// `claimSchemesFrom`. For the specs of whatever reads a typed or linked address of such a scheme, since no scheme but a descriptor's is known to the table until a row claims it.
import type { ProtocolIntegration } from '../../../contracts/index.js'
import { installed, seeded } from '../../../integrations/tests/fixtures.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { claimSchemesFrom } from '../scheme-claims.js'

/** Claims every scheme `declaration` serves, from a registry holding its rows, and returns how to take the claims back. */
export function claimPackageSchemes (declaration: ProtocolIntegration): () => void {
  const entries = seeded(...declaration.schemes.map((scheme) => installed(declaration, scheme)))
  const following = claimSchemesFrom([{ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} }])
  return () => {
    following.stop()
    BUILTIN_ADDRESSES.claimSchemes([])
  }
}
