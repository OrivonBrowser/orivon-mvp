// The two documents of the built-in network nodes: each a hidden page that loads its script from the bundle and nothing from anywhere else.
import { BITCOIN_NAME, BITCOIN_SCRIPT_PATH, PRICES_NAME, PRICES_SCRIPT_PATH } from './declaration.js'

const pageOf = (title: string, script: string): string => `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<script src="${script}"></script>
`

export const BITCOIN_PAGE = pageOf(BITCOIN_NAME, BITCOIN_SCRIPT_PATH)
export const PRICES_PAGE = pageOf(PRICES_NAME, PRICES_SCRIPT_PATH)
