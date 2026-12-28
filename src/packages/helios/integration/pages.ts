// The two documents of the package: the hidden page the node runs in, which loads its script from the bundle and nothing from anywhere else, and the package's own page, where the person
// chooses the servers Ethereum's and Gnosis Chain's clients ask. Each loads one script of the bundle and holds none of its own; the page's script (`gui.ts`) fills in what is the person's.
import { GNOSIS_ENDPOINTS, ETHEREUM_ENDPOINTS } from './endpoints.js'
import { HELIOS_GUI_SCRIPT_PATH, HELIOS_NAME, HELIOS_SCRIPT_PATH } from './declaration.js'
import type { ServerChain } from './servers.js'

export const HELIOS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<script src="${HELIOS_SCRIPT_PATH}"></script>
`

const listed = (servers: readonly string[]): string => servers.map((server) => `<li>${new URL(server).host}</li>`).join('')

/** The words beside the choices. A server on a home network is not here: the package reaches the internet and this computer only. */
export const SERVERS_HELP = "Orivon's servers are the public Ethereum servers Helios asks by default. With your own, yours are asked instead of Orivon's, and Orivon's are not tried when yours fail: a .eth or .og name waits until yours answer again. A site that runs on its own tunnel is the one exception: it asks Orivon's servers, through that tunnel. Every answer is still checked on this computer, so a server can stop a .eth site from loading but never make one show the wrong site. A server learns the names you open; an address with a key in it ties them to your account there, even through a tunnel. A change applies at once."
export const RPCS_HELP = 'Up to four addresses, asked in the order listed. An address on the internet starts with https://, like https://mainnet.infura.io/v3/your-key. For a node on this computer, type its address, like http://127.0.0.1:8545. Leave the list empty to keep asking Orivon\'s servers.'
export const BEACON_HELP = "Optional. Helios starts from a recent checkpoint, which this server must be able to give. An address has no ? part. Leave it empty to keep asking Orivon's beacon server."

export const GNOSIS_SERVERS_HELP = "Orivon's servers are the public Gnosis Chain servers Helios asks by default. With your own, yours are asked instead of Orivon's, and Orivon's are not tried when yours fail: Swarm content waits until yours answer again. A site that runs on its own tunnel is the one exception: it asks Orivon's servers, through that tunnel. Every answer is still checked on this computer, so a server can stop a read from answering but never make it answer falsely. A server learns which accounts and contracts a page reads on Gnosis Chain, and the reads the Swarm node makes while it loads Swarm content; an address with a key in it ties them to your account there, even through a tunnel. A change applies at once."
export const GNOSIS_RPCS_HELP = 'Up to four addresses, asked in the order listed. An address on the internet starts with https://, like https://rpc.gnosischain.com/your-key. For a node on this computer, type its address, like http://127.0.0.1:8545. Leave the list empty to keep asking Orivon\'s Gnosis Chain servers.'
export const GNOSIS_BEACON_HELP = "Optional. Helios starts from a recent checkpoint, which this server must be able to give, and it is the only server asked for one. An address has no ? part. Leave it empty to keep asking Orivon's Gnosis Chain beacon servers."

/** What the page says of the servers of one chain: its name, the words beside its choices and the servers Orivon asks. */
const CHAIN_PAGE: Readonly<Record<ServerChain, { readonly name: string, readonly help: string, readonly rpcs: string, readonly beacon: string, readonly defaults: { readonly executionRpcs: readonly string[], readonly logRpcs?: readonly string[], readonly consensusRpc: string } }>> = {
  ethereum: { name: 'Ethereum', help: SERVERS_HELP, rpcs: RPCS_HELP, beacon: BEACON_HELP, defaults: ETHEREUM_ENDPOINTS },
  gnosis: { name: 'Gnosis Chain', help: GNOSIS_SERVERS_HELP, rpcs: GNOSIS_RPCS_HELP, beacon: GNOSIS_BEACON_HELP, defaults: GNOSIS_ENDPOINTS }
}

/** The form of one chain's servers and the list of the ones Orivon asks: every id is prefixed with the chain, so the page's script finds each chain's own. */
function serversSection (chain: ServerChain): string {
  const { name, help, rpcs, beacon, defaults } = CHAIN_PAGE[chain]
  return `<h2>${name} servers</h2>
<form id="${chain}-servers">
<fieldset>
<legend>${name} servers</legend>
<p>${help}</p>
<label><input type="radio" name="${chain}-choice" value="orivon"> Orivon's servers</label>
<label><input type="radio" name="${chain}-choice" value="custom"> Your own servers</label>
</fieldset>
<div id="${chain}-own">
<label for="${chain}-rpcs">Your ${name} servers</label>
<p>${rpcs}</p>
<textarea id="${chain}-rpcs" rows="4" spellcheck="false" autocomplete="off" placeholder="Add an address, like https://rpc.example.com/key"></textarea>
<label for="${chain}-beacon">Your ${name} beacon server</label>
<p>${beacon}</p>
<input id="${chain}-beacon" type="text" spellcheck="false" autocomplete="off" placeholder="Add an address, like https://beacon.example.com">
</div>
<p id="${chain}-problem" role="alert"></p>
<p id="${chain}-saved" role="status"></p>
<button type="submit">Save</button>
</form>
<h3>Orivon's ${name} servers</h3>
<p>Execution servers, asked in turn:</p>
<ul>${listed(defaults.executionRpcs)}</ul>
${defaults.logRpcs === undefined ? '' : `<p>Execution servers for the history of .og names, asked first for logs:</p>
<ul>${listed(defaults.logRpcs)}</ul>
`}<p>Consensus server:</p>
<ul>${listed([defaults.consensusRpc])}</ul>
`
}

export const HELIOS_ABOUT_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${HELIOS_NAME}</title>
<h1>${HELIOS_NAME}</h1>
<p>Helios is the light client the browser reads Ethereum and Gnosis Chain with. It follows each chain's consensus and checks each answer against it, so a server it asks can fail to answer but cannot make it believe a false balance, contract or name.</p>
<div id="carry"></div>
${serversSection('ethereum')}${serversSection('gnosis')}<script src="${HELIOS_GUI_SCRIPT_PATH}"></script>
`
