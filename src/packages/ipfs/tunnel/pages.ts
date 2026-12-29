// The one document of the tunnel reads' integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { TUNNEL_SCRIPT_PATH } from './declaration.js'

export const TUNNEL_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>IPFS gateways</title>
<script src="${TUNNEL_SCRIPT_PATH}"></script>
`
