// The one document of the eth:// integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { ETHFS_SCRIPT_PATH } from './declaration.js'

export const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>eth:// on Ethereum</title>
<script src="${ETHFS_SCRIPT_PATH}"></script>
`
