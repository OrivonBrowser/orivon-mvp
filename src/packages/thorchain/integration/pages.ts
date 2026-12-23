// The documents of the THORChain node and of the swap: hidden pages that each load their script from the bundle and nothing from anywhere else.
import { SWAP_NAME, SWAP_SCRIPT_PATH, THORNODE_NAME, THORNODE_SCRIPT_PATH } from './declaration.js'

export const THORNODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${THORNODE_NAME}</title>
<script src="${THORNODE_SCRIPT_PATH}"></script>
`

export const SWAP_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWAP_NAME}</title>
<script src="${SWAP_SCRIPT_PATH}"></script>
`
