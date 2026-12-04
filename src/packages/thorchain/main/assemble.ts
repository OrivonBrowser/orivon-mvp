// The built-in THORChain node's bundle: its page, its script and the manifest that declares the integration, made by the assembly every shipped integration's bundle goes through
// (`../../../main/shipped-bundle/assemble.ts`). The build runs this once and embeds the result (embedded.ts).
import { THORCHAIN_ORIGIN, THORCHAIN_VERSION, THORNODE_ENTRY, THORNODE_SCRIPT_PATH, thorchainManifest } from '../integration/declaration.js'
import { THORNODE_PAGE } from '../integration/pages.js'
import { assembleShipped } from '../../../main/shipped-bundle/assemble.js'
import type { EmbeddedBundle } from '../../../main/shipped-bundle/assemble.js'

/** The script the build made from `thornode-host.ts`. */
export interface ThorchainScripts {
  readonly thornode: string
}

export async function assembleThorchain (scripts: ThorchainScripts): Promise<EmbeddedBundle> {
  const pages = { [`/${THORNODE_ENTRY}`]: THORNODE_PAGE, [THORNODE_SCRIPT_PATH]: scripts.thornode }
  return await assembleShipped({ origin: THORCHAIN_ORIGIN, version: THORCHAIN_VERSION, pages, manifest: thorchainManifest })
}
