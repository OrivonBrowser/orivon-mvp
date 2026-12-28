// What a fixture Crypto's pages are answered with: the doors a coin's pages find it under, and the code that answers them. The fixtures of `test/apps/integrations/` import
// nothing of the browser, so a support hands them both in: the declarations and the `page` of the browser's own Crypto of the coin, bundled here into the script the
// fixture's page runs (`window.fixturePage`). A page then sees `window.nostr`, `window.ethereum` or the Bitcoin provider served by the installed fixture.
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from '../../src/packages/wallet/integration/doors.js'
import type { PageDoor } from '../../src/contracts/index.js'

export type DoorCoin = 'nostr' | 'ethereum' | 'bitcoin'

const PAGES: Readonly<Record<DoorCoin, { readonly module: string, readonly create: string, readonly title: string, readonly doors: readonly PageDoor[] }>> = {
  nostr: { module: './src/packages/wallet/nostr/page/nostr.js', create: 'createNostrPage', title: 'Test Nostr', doors: [NOSTR_DOOR] },
  ethereum: { module: './src/packages/wallet/eth/page/ethereum.js', create: 'createEthPage', title: 'Test Ethereum', doors: [ETHEREUM_DOOR] },
  bitcoin: { module: './src/packages/wallet/btc/page/index.js', create: 'createBtcPage', title: 'Test Bitcoin', doors: [BITCOIN_DOOR, WEBLN_DOOR] }
}

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const scripts = new Map<DoorCoin, Promise<string>>()

async function bundled (coin: DoorCoin): Promise<string> {
  const { module, create } = PAGES[coin]
  const built = await build({
    stdin: { contents: `import { ${create} } from '${module}'\nwindow.fixturePage = { ${coin}: ${create}() }\n`, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false
  })
  return built.outputFiles[0]?.text ?? ''
}

/** The doors and the page script of `coin`, as the options of a fixture site take them. */
export async function fixtureDoors (coin: DoorCoin): Promise<{ readonly page: readonly PageDoor[], readonly pageScript: string }> {
  let script = scripts.get(coin)
  if (script === undefined) {
    script = bundled(coin)
    scripts.set(coin, script)
  }
  // A door is listed under the name of the Crypto that declares it, which is the fixture's.
  return { page: PAGES[coin].doors.map((door) => ({ ...door, title: PAGES[coin].title })), pageScript: await script }
}
