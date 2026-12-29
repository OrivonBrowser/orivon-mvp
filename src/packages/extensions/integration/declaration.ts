// What the extensions package carries, declared exactly as a site that carries a browser extension declares it in its manifest: an `extension`
// integration whose `hash` is the SHA-256 of the `.crx`. The file is the one the build fetches (`resources/default-profile/bundled-extensions.json` lists it,
// and a unit keeps the two level); the package's packet carries it as a file of its site (`../packet.ts`).
import type { ExtensionIntegration } from '../../../contracts/index.js'

/** The name of the package, which only a pre-installed packet may take. */
export const EXTENSIONS_NAME = 'orivon.extensions'
export const EXTENSIONS_TITLE = 'Default Extensions'
export const EXTENSIONS_SUMMARY = 'The extensions a new profile starts with: uBlock Origin, which blocks ads and trackers.'

/** uBlock Origin: its declaration id, which the packet's listing and the build's list name it by. */
export const UBLOCK_ORIGIN_DECLARATION: ExtensionIntegration = {
  type: 'extension',
  id: 'ublock-origin',
  name: 'uBlock Origin',
  crx: 'ublock-origin.crx',
  hash: 'd688ed3f0262ec4f8bdcd4c8f65987c5444c560aeb387a9e02aca1facdfa7046'
}

/** Every extension the package carries, in the order its page lists them. */
export const EXTENSIONS_DECLARATIONS: readonly ExtensionIntegration[] = [UBLOCK_ORIGIN_DECLARATION]
