// The document of the built-in Bitcoin node: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { BITCOIN_NAME, BITCOIN_SCRIPT_PATH } from './declaration.js'

const pageOf = (title: string, script: string): string => `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<script src="${script}"></script>
`

export const BITCOIN_PAGE = pageOf(BITCOIN_NAME, BITCOIN_SCRIPT_PATH)
