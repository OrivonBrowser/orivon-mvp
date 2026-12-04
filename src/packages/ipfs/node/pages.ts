// The one document of the IPFS node's integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { NODE_SCRIPT_PATH } from './declaration.js'

export const NODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Orivon's IPFS node</title>
<script src="${NODE_SCRIPT_PATH}"></script>
`
