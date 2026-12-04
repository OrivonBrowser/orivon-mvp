// The nine engines as the rest of the repository's tests read them: the rows the registry holds once the package's site is added at a profile's first start, each an
// installed row of the site's name. A test of core may name them: this is the package's own data, never core's.
import type { NewInstalled } from '../../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import { SEARCH_ENGINES } from '../../integration/engines.js'
import { SEARCH_PACKET } from '../index.js'

/** The origin the engines are added from: the origin of the listing's address. */
export const SEARCH_SITE = `https://${SEARCH_PACKET.address}`

/** The id of the row of an engine, by the id of its declaration. */
export const rowOf = (declarationId: string): string => `${SEARCH_SITE}#${declarationId}`

/** The nine engines as rows ready to add to a registry, in the order a new profile lists them. */
export const searchPacketRows = (): readonly NewInstalled[] => SEARCH_ENGINES.map((declaration) => ({
  builtIn: false, origin: SEARCH_SITE, declaration, declarationHash: declarationHashOf(declaration), key: 'search', installedAt: 2
}))

export { SEARCH_ENGINES }
