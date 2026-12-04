// The files of the built-in THORChain node, made for the browser to carry: the page script, bundled from src/packages/thorchain/integration/ into one file with nothing to load beside it,
// put together with the page and the manifest of the declaration and pinned by src/main/shipped-bundle/assemble.ts.
// electron.vite.config.ts embeds the result in the main build; a unit test builds it the same way.
import { assembleThorchain } from '../../../src/packages/thorchain/main/assemble.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
import { pageScript } from './page-script.js'

export const BUILTIN_THORCHAIN_SOURCE = 'src/packages/thorchain/integration/thornode-host.ts'

export async function builtinThorchainBundle (root: string): Promise<EmbeddedBundle> {
  return await assembleThorchain({ thornode: await pageScript(root, BUILTIN_THORCHAIN_SOURCE, 'orivonThorchain') })
}
