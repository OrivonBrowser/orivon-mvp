// What the built-in extensions package carries, declared exactly as a site that carries a browser extension declares it in its manifest: an `extension`
// integration whose `hash` is the SHA-256 of the `.crx`. The files are the ones the build fetches and unpacks (`resources/default-profile/bundled-extensions.json`
// lists them, and a unit keeps the two level). Imported by the browser, which reads the package and offers each declaration like any carried extension's.
import type { ExtensionIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'

/** The name of the package, which only a built-in may take. */
export const EXTENSIONS_NAME = 'orivon.extensions'
/** The origin the package's files are said to come from: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const EXTENSIONS_ORIGIN = `https://extensions.${RESERVED_HOST}`
export const EXTENSIONS_TITLE = 'Default Extensions'
export const EXTENSIONS_SUMMARY = 'The extensions a new profile starts with: uBlock Origin, which blocks ads and trackers.'
/** The id of the bundled mark the package's card shows (`src/renderer/assets/integrations/`). */
export const EXTENSIONS_MARK = 'shield'

/** uBlock Origin: its declaration id, which `default-extensions.json` and the build's list name it by. */
export const UBLOCK_ORIGIN_DECLARATION: ExtensionIntegration = {
  type: 'extension',
  id: 'ublock-origin',
  name: 'uBlock Origin',
  crx: 'ublock-origin.crx',
  hash: 'd688ed3f0262ec4f8bdcd4c8f65987c5444c560aeb387a9e02aca1facdfa7046'
}

/** Every extension the package carries, in the order its page lists them. */
export const EXTENSIONS_DECLARATIONS: readonly ExtensionIntegration[] = [UBLOCK_ORIGIN_DECLARATION]
