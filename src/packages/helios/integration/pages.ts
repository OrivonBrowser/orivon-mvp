// The two documents of the package: the hidden page the node runs in, which loads its script from the bundle and nothing from anywhere else, and the package's own page, which
// says what the node is and which servers it asks. Neither holds a script of its own beyond the node's.
import { DEFAULT_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { HELIOS_NAME, HELIOS_SCRIPT_PATH } from './declaration.js'

export const HELIOS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<script src="${HELIOS_SCRIPT_PATH}"></script>
`

const listed = (servers: readonly string[]): string => servers.map((server) => `<li>${new URL(server).host}</li>`).join('')

export const HELIOS_ABOUT_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<h1>${HELIOS_NAME}</h1>
<p>Helios is the light client the browser reads Ethereum with. It follows the chain's consensus and checks each answer against it, so a server it asks can fail to answer but cannot make it believe a false balance, contract or name.</p>
<h2>Servers it asks</h2>
<p>Execution servers, asked in turn:</p>
<ul>${listed(DEFAULT_ENDPOINTS.executionRpcs)}</ul>
<p>Consensus server:</p>
<ul>${listed([DEFAULT_ENDPOINTS.consensusRpc])}</ul>
`
