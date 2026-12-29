// How the `.og` package declares its second resolver: og.limo's own address for a name that has no site on Ethereum. It is a declaration of its own, so the person
// turns it off alone and its network access is not the first resolver's: a Worker holds no grant, so it runs as a hidden page. Imported by the build and by its script.
import type { NameResolutionIntegration } from '../../../contracts/index.js'
import { ETHEREUM_CODE, NAMES_CODE, OG_ICON, OG_NAMESPACE } from '../integration/declaration.js'

export const OG_LIMO_DECLARATION_ID = 'og-limo'
/** What the person reads for the resolver, on its row. */
export const OG_LIMO_NAME = 'OG.LIMO websites'
export const OG_LIMO_ENTRY = 'limo.html'
export const OG_LIMO_SCRIPT_PATH = '/limo.js'

/** The one server the declaration names, which the broker holds the page to. */
export const OG_LIMO_HOST = 'og.limo'
export const OG_LIMO_SERVER = `${OG_LIMO_HOST}:443`

export const OG_LIMO_DECLARATION: NameResolutionIntegration = {
  type: 'name-resolution',
  id: OG_LIMO_DECLARATION_ID,
  name: OG_LIMO_NAME,
  hosting: 'page',
  entry: OG_LIMO_ENTRY,
  icon: OG_ICON,
  namespaces: [OG_NAMESPACE],
  codes: [NAMES_CODE],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads from Ethereum who holds a name, so that og.limo is asked only about names held by a wrapper. A node that cannot prove the answer is passed over.' }
  ],
  capabilities: { net: { https: { connect: [OG_LIMO_SERVER] } } }
}
