// The documents of the EthFS package: for each integration a hidden page that loads its script from the bundle and nothing from anywhere else.
import { ETHFS_NODE_SCRIPT_PATH, ETHFS_SCRIPT_PATH } from './declaration.js'

export const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>eth:// on Ethereum</title>
<script src="${ETHFS_SCRIPT_PATH}"></script>
`

export const NODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>EthFS</title>
<script src="${ETHFS_NODE_SCRIPT_PATH}"></script>
`
