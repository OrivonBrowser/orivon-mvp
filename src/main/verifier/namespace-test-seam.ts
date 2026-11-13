// Test builds only: namespaces mapped to the verifier at launch besides the release's known list and the installed rows',
// read from `ORIVON_TEST_KNOWN_NAMESPACES` (comma separated, each a dot and a label). A suite that installs a resolver for a
// namespace of its own while the browser runs needs it mapped before ready, as Chromium reads the rules once. Gated on the
// same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an ordinary build carries none of it;
// scripts/check-dev-grant-absent.mjs proves that by looking for the variable's name in the output.

import { isEngineFirstNamespace, isReservedNamespace } from '../../integrations/reserved.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/**
 * The namespaces `raw` names. Throws on an entry that is not a namespace Orivon can route or that is reserved: the value ends
 * up in a command-line switch, and a suite naming a namespace it cannot have must fail loudly.
 */
export function parseKnownNamespaceSeam (raw: string | undefined): readonly string[] {
  const names = (raw ?? '').split(',').map((entry) => entry.trim()).filter((entry) => entry !== '')
  for (const name of names) {
    // A name the internet's DNS answers is never mapped at launch: the map would take every host under it from DNS.
    if (isReservedNamespace(name) || isEngineFirstNamespace(name)) throw new Error(`ORIVON_TEST_KNOWN_NAMESPACES names ${name}, which is reserved`)
    if (installedNamesDescriptor([name], []) === undefined) throw new Error(`ORIVON_TEST_KNOWN_NAMESPACES names ${JSON.stringify(name)}, which is not a namespace Orivon can route (a dot and a lowercase label)`)
  }
  return [...new Set(names)]
}

/** The namespaces a test build was asked to map; none in an ordinary build. */
export function testKnownNamespaces (): readonly string[] {
  return SEAM_ENABLED ? parseKnownNamespaceSeam(process.env['ORIVON_TEST_KNOWN_NAMESPACES']) : []
}
