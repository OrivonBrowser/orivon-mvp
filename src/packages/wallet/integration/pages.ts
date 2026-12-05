// The documents of the wallet package: the hidden page of an Address list, the hidden page of the Account's host, which loads its script from the bundle and nothing from anywhere else, the page of the
// Account's panel, which is its setup and the body its signing sheet draws, the hidden pages of the Ethereum, Bitcoin and Nostr Cryptos' hosts and the hidden page of the links row. None loads a style, a font or an image from outside the bundle.
import { ACCOUNT_NAME, BTC_CRYPTO_NAME, BTC_HOST_SCRIPT_PATH, ETH_CRYPTO_NAME, ETH_HOST_SCRIPT_PATH, HOST_SCRIPT_PATH, LINKS_NAME, LINKS_SCRIPT_PATH, NOSTR_CRYPTO_NAME, NOSTR_HOST_SCRIPT_PATH, PANEL_SCRIPT_PATH } from './declaration.js'
import { LISTS_SCRIPT_PATH } from './lists.js'

/** The hidden page of an Address list: it loads the one script every list shares from the bundle, and nothing from anywhere else. The list is the page's own path. */
export const listPage = (name: string): string => `<!doctype html>
<meta charset="utf-8">
<title>${name}</title>
<script src="${LISTS_SCRIPT_PATH}"></script>
`

export const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${ACCOUNT_NAME}</title>
<script src="${HOST_SCRIPT_PATH}"></script>
`

/** The hidden page of the Ethereum Crypto's host: its script from the bundle and nothing from anywhere else. */
export const ETH_HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${ETH_CRYPTO_NAME}</title>
<script src="${ETH_HOST_SCRIPT_PATH}"></script>
`

/** The hidden page of the Bitcoin Crypto's host: its script from the bundle and nothing from anywhere else. */
export const BTC_HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${BTC_CRYPTO_NAME}</title>
<script src="${BTC_HOST_SCRIPT_PATH}"></script>
`

/** The hidden page of the Nostr Crypto's host: its script from the bundle and nothing from anywhere else. */
export const NOSTR_HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${NOSTR_CRYPTO_NAME}</title>
<script src="${NOSTR_HOST_SCRIPT_PATH}"></script>
`

/** The hidden page of the links row, which loads its script from the bundle and nothing from anywhere else. */
export const LINKS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${LINKS_NAME}</title>
<script src="${LINKS_SCRIPT_PATH}"></script>
`

export const PANEL_PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${ACCOUNT_NAME} setup</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 12px; }
  h1 { font-size: 16px; margin: 0 0 8px; }
  h2 { font-size: 14px; margin: 16px 0 6px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { border: 1px solid GrayText; border-radius: 6px; padding: 8px; margin: 6px 0; }
  .muted { color: GrayText; }
  .phrase { font: 15px ui-monospace, monospace; user-select: all; padding: 8px; border: 1px dashed GrayText; margin: 6px 0; }
  textarea, input[type="text"] { width: 100%; box-sizing: border-box; font: inherit; }
  button { font: inherit; margin: 4px 4px 0 0; }
</style>
<main>
  <h1 id="title">${ACCOUNT_NAME}</h1>
  <p id="notice" class="muted" role="status"></p>
  <ul id="accounts"></ul>
  <div id="forms"></div>
</main>
<script src="${PANEL_SCRIPT_PATH}"></script>
`
