// The document of the Uniswap integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { SWAP_NAME, SWAP_SCRIPT_PATH } from './declaration.js'

export const SWAP_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWAP_NAME}</title>
<script src="${SWAP_SCRIPT_PATH}"></script>
`
