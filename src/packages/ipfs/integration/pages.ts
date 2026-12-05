// The one document of the IPFS reader's integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { READER_SCRIPT_PATH } from './declaration.js'

export const READER_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>IPFS</title>
<script src="${READER_SCRIPT_PATH}"></script>
`
