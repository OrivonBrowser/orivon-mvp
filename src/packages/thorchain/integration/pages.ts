// The document of the built-in THORChain node: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { THORNODE_NAME, THORNODE_SCRIPT_PATH } from './declaration.js'

export const THORNODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${THORNODE_NAME}</title>
<script src="${THORNODE_SCRIPT_PATH}"></script>
`
