// The built-in web3:// integration's bundle: its page, its script and the manifest that declares it, made by the assembly every shipped
// integration's bundle goes through (`../../../main/shipped-bundle/assemble.ts`). The build runs this once and embeds the result (embedded.ts).
import { HOST_PAGE } from '../integration/pages.js'
import { WEB3_ETHSTORAGE_WORKER_PATH, WEB3_ORIGIN, WEB3_SCRIPT_PATH, WEB3_VERSION, web3Manifest } from '../integration/declaration.js'
import { assembleShipped } from '../../../main/shipped-bundle/assemble.js'
import type { EmbeddedBundle } from '../../../main/shipped-bundle/assemble.js'

/** The scripts the build made from `host.ts` and `ethstorage-worker.ts`. */
export interface Web3Scripts {
  readonly host: string
  /** The worker the hidden page starts to hash the pieces of an EthStorage file. */
  readonly ethstorageWorker: string
}

export async function assembleWeb3 (scripts: Web3Scripts): Promise<EmbeddedBundle> {
  const pages = { '/index.html': HOST_PAGE, [WEB3_SCRIPT_PATH]: scripts.host, [WEB3_ETHSTORAGE_WORKER_PATH]: scripts.ethstorageWorker }
  return await assembleShipped({ origin: WEB3_ORIGIN, version: WEB3_VERSION, pages, manifest: web3Manifest })
}
