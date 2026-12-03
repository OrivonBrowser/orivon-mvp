// The mark of a built-in integration beside its name, or the letter tile when it names none or the build bundles none.
// The ids are the ones main sends (`src/main/integrations/builtins/marks.ts`); each file is in `assets/integrations/`, whose
// README says where it came from, except Nym's, which the tunnel list already bundles.
import { h } from './dom.js'
import { letterTile } from './letter-tile.js'

/** The bundled marks by id. A file of the folder that no id names fails the unit test of this table. */
export const SERVICE_MARKS: Readonly<Record<string, string>> = {
  anthropic: new URL('../../assets/integrations/anthropic.png', import.meta.url).href,
  arweave: new URL('../../assets/integrations/arweave.png', import.meta.url).href,
  bing: new URL('../../assets/integrations/bing.svg', import.meta.url).href,
  bitcoin: new URL('../../assets/integrations/bitcoin.png', import.meta.url).href,
  bittorrent: new URL('../../assets/integrations/bittorrent.png', import.meta.url).href,
  boltz: new URL('../../assets/integrations/boltz.svg', import.meta.url).href,
  brave: new URL('../../assets/integrations/brave.svg', import.meta.url).href,
  chainlink: new URL('../../assets/integrations/chainlink.svg', import.meta.url).href,
  claude: new URL('../../assets/integrations/claude.png', import.meta.url).href,
  duckduckgo: new URL('../../assets/integrations/duckduckgo.svg', import.meta.url).href,
  ecosia: new URL('../../assets/integrations/ecosia.png', import.meta.url).href,
  ens: new URL('../../assets/integrations/ens.svg', import.meta.url).href,
  ethereum: new URL('../../assets/integrations/ethereum.svg', import.meta.url).href,
  explore: new URL('../../assets/integrations/explore.svg', import.meta.url).href,
  gemini: new URL('../../assets/integrations/gemini.png', import.meta.url).href,
  gnosis: new URL('../../assets/integrations/gnosis.png', import.meta.url).href,
  google: new URL('../../assets/integrations/google.png', import.meta.url).href,
  helios: new URL('../../assets/integrations/helios.png', import.meta.url).href,
  ipfs: new URL('../../assets/integrations/ipfs.svg', import.meta.url).href,
  ledger: new URL('../../assets/integrations/ledger.png', import.meta.url).href,
  mempool: new URL('../../assets/integrations/mempool.png', import.meta.url).href,
  mojeek: new URL('../../assets/integrations/mojeek.svg', import.meta.url).href,
  nostr: new URL('../../assets/integrations/nostr.png', import.meta.url).href,
  nym: new URL('../../assets/tunnels/nym.png', import.meta.url).href,
  ollama: new URL('../../assets/integrations/ollama.png', import.meta.url).href,
  openai: new URL('../../assets/integrations/openai.png', import.meta.url).href,
  openrouter: new URL('../../assets/integrations/openrouter.png', import.meta.url).href,
  orivon: new URL('../../assets/integrations/orivon.png', import.meta.url).href,
  qwant: new URL('../../assets/integrations/qwant.png', import.meta.url).href,
  shield: new URL('../../assets/integrations/shield.png', import.meta.url).href,
  sqlite: new URL('../../assets/integrations/sqlite.png', import.meta.url).href,
  startpage: new URL('../../assets/integrations/startpage.svg', import.meta.url).href,
  swarm: new URL('../../assets/integrations/swarm.png', import.meta.url).href,
  thorchain: new URL('../../assets/integrations/thorchain.png', import.meta.url).href,
  uniswap: new URL('../../assets/integrations/uniswap.svg', import.meta.url).href,
  xai: new URL('../../assets/integrations/xai.png', import.meta.url).href
}

/** The address of the bundled mark `id` names, or undefined for no id, and for one this build does not bundle. */
export function serviceMark (id: string | undefined): string | undefined {
  return id === undefined || !Object.hasOwn(SERVICE_MARKS, id) ? undefined : SERVICE_MARKS[id]
}

/** The shape of the `data:` URLs main hands over for an installed integration's icon: the types the contract names, in base64. Anything else is not drawn. */
const VETTED_ICON = /^data:image\/(?:png|webp|x-icon|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/

/** The icon main vetted for an installed integration, or undefined for anything that is not that shape. */
export function vettedIcon (url: string | undefined): string | undefined {
  return url !== undefined && VETTED_ICON.test(url) ? url : undefined
}

/**
 * The mark `id` names, or else the icon `vetted` carries (an installed integration's, as main sent it), in an `img` that
 * `className` sizes; the letter tile of `name` when neither is there. A mark that fails to load is replaced by the tile, so a
 * row never shows a broken image. The mark is decoration: the name beside it is what is read out.
 */
export function serviceIcon (id: string | undefined, name: string, className: string, tag: 'span' | 'div' = 'span', vetted?: string): HTMLElement {
  const src = serviceMark(id) ?? vettedIcon(vetted)
  if (src === undefined) return letterTile(name, className, tag)
  const img = h('img', { className: `${className} service-mark`, src, alt: '', draggable: false })
  img.setAttribute('aria-hidden', 'true')
  img.addEventListener('error', () => { img.replaceWith(letterTile(name, className, tag)) }, { once: true })
  return img
}
