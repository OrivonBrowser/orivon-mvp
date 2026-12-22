// The document of the EthFS node: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { ETHFS_NODE_SCRIPT_PATH } from './declaration.js'

export const NODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>EthFS</title>
<script src="${ETHFS_NODE_SCRIPT_PATH}"></script>
`
