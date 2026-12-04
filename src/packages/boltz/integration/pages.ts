// The document of the Boltz node: a hidden page that loads its script from the package's files and nothing from anywhere else.
import { BOLTZ_NODE_NAME, BOLTZ_SCRIPT_PATH } from './declaration.js'

export const BOLTZ_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${BOLTZ_NODE_NAME}</title>
<script src="${BOLTZ_SCRIPT_PATH}"></script>
`
