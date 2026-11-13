// The built-in web3:// integration's bundle: its page, its script and the manifest that declares it, made by the assembly every shipped
// integration's bundle goes through (`../shipped-bundle/assemble.ts`). The build runs this once and embeds the result (embedded.ts).
import { HOST_PAGE } from '../../builtin-web3/pages.js'
import { WEB3_ORIGIN, WEB3_SCRIPT_PATH, WEB3_VERSION, web3Manifest } from '../../builtin-web3/declaration.js'
import { assembleShipped } from '../shipped-bundle/assemble.js'
import type { EmbeddedBundle } from '../shipped-bundle/assemble.js'

/** The script the build made from `host.ts`. */
export interface Web3Scripts {
  readonly host: string
}

export async function assembleWeb3 (scripts: Web3Scripts): Promise<EmbeddedBundle> {
  const pages = { '/index.html': HOST_PAGE, [WEB3_SCRIPT_PATH]: scripts.host }
  return await assembleShipped({ origin: WEB3_ORIGIN, version: WEB3_VERSION, pages, manifest: web3Manifest })
}
