// The two documents of the package: the hidden page the node runs in, which loads its script from the bundle and nothing from anywhere else, and the package's own page, where the person
// chooses the servers Ethereum's client asks. Each loads one script of the bundle and holds none of its own; the page's script (`gui.ts`) fills in what is the person's.
import { DEFAULT_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { HELIOS_GUI_SCRIPT_PATH, HELIOS_NAME, HELIOS_SCRIPT_PATH } from './declaration.js'

export const HELIOS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<script src="${HELIOS_SCRIPT_PATH}"></script>
`

const listed = (servers: readonly string[]): string => servers.map((server) => `<li>${new URL(server).host}</li>`).join('')

/** The words beside the choices. A server on a home network is not here: the package reaches the internet and this computer only. */
export const SERVERS_HELP = "Orivon's servers are the public Ethereum servers Helios asks by default. With your own, yours are asked instead of Orivon's, and Orivon's are not tried when yours fail: a .eth or .og name waits until yours answer again. Every answer is still checked on this computer, so a server can stop a .eth site from loading but never make one show the wrong site. A server learns the names you open; an address with a key in it ties them to your account there, even through a tunnel. A change applies at once."
export const RPCS_HELP = 'Up to four addresses, asked in the order listed. An address on the internet starts with https://, like https://mainnet.infura.io/v3/your-key. For a node on this computer, type its address, like http://127.0.0.1:8545. Leave the list empty to keep asking Orivon\'s servers.'
export const BEACON_HELP = "Optional. Helios starts from a recent checkpoint, which this server must be able to give. An address has no ? part. Leave it empty to keep asking Orivon's beacon server."

export const HELIOS_ABOUT_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<h1>${HELIOS_NAME}</h1>
<p>Helios is the light client the browser reads Ethereum with. It follows the chain's consensus and checks each answer against it, so a server it asks can fail to answer but cannot make it believe a false balance, contract or name.</p>
<div id="carry"></div>
<h2>Servers it asks</h2>
<form id="servers">
<fieldset>
<legend>Ethereum servers</legend>
<p>${SERVERS_HELP}</p>
<label><input type="radio" name="choice" value="orivon"> Orivon's servers</label>
<label><input type="radio" name="choice" value="custom"> Your own servers</label>
</fieldset>
<div id="own">
<label for="rpcs">Your Ethereum servers</label>
<p>${RPCS_HELP}</p>
<textarea id="rpcs" rows="4" spellcheck="false" autocomplete="off" placeholder="Add an address, like https://rpc.example.com/key"></textarea>
<label for="beacon">Your beacon server</label>
<p>${BEACON_HELP}</p>
<input id="beacon" type="text" spellcheck="false" autocomplete="off" placeholder="Add an address, like https://beacon.example.com">
</div>
<p id="problem" role="alert"></p>
<p id="saved" role="status"></p>
<button type="submit">Save</button>
</form>
<h2>Orivon's servers</h2>
<p>Execution servers, asked in turn:</p>
<ul>${listed(DEFAULT_ENDPOINTS.executionRpcs)}</ul>
<p>Consensus server:</p>
<ul>${listed([DEFAULT_ENDPOINTS.consensusRpc])}</ul>
<script src="${HELIOS_GUI_SCRIPT_PATH}"></script>
`
