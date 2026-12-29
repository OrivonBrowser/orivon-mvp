// The documents of the Boltz node and of the swap: hidden pages that each load their script from the package's files and nothing from anywhere else.
import { BOLTZ_NODE_NAME, BOLTZ_SCRIPT_PATH, SWAP_NAME, SWAP_SCRIPT_PATH } from './declaration.js'

export const BOLTZ_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${BOLTZ_NODE_NAME}</title>
<script src="${BOLTZ_SCRIPT_PATH}"></script>
`

export const SWAP_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWAP_NAME}</title>
<script src="${SWAP_SCRIPT_PATH}"></script>
`
