// The one document of the built-in web3:// integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { WEB3_SCRIPT_PATH } from './declaration.js'

export const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>web3:// on Ethereum</title>
<script src="${WEB3_SCRIPT_PATH}"></script>
`
