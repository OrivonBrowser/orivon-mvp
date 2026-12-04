import type { Section } from '../model.js'
import { ipfsNodeInUse, loadOrderSummary } from '../../shared/load-order-model.js'
import { endpointListControl } from '../controls/endpoint-list.js'

export const web3: Section = {
  id: 'web3',
  title: 'Web3',
  rows: [
    {
      id: 'web3-score-provider',
      label: 'Web3 Score providers',
      help: 'Where Orivon reads judged Web3 Score levels, such as whether a site\'s code is open source. Which providers it asks, and in which order, are set in Integrations (orivon://settings/integrations/type/web3-score). Orivon asks each provider for a group of scores named by the start of a hash, one of at most 256, so a provider learns the group, never the site, though one that scores only a few sites can guess. Unless you change it, Orivon\'s own provider is used.',
      keywords: ['web3 score', 'score', 'provider', 'providers', 'trustlessity', 'judged', 'level', 'privacy', 'integrations', 'attila', 'mix'],
      control: { type: 'info', text: () => 'Change in Integrations, under Scores' }
    },
    {
      id: 'web3-soften-level-4',
      label: 'Soften high-risk colours for Level 4 sites',
      help: 'When your first Web3 Score provider rates a site Level 4 and no provider warns about it, its high-risk requests show in amber instead of red. Severe requests never change. What the site may do does not change.',
      keywords: ['soften', 'risk', 'red', 'amber', 'colour', 'color', 'level 4', 'score', 'warning', 'permission', 'prompt'],
      control: { type: 'toggle', key: 'consent.softenForLevel4' }
    },
    {
      id: 'web3-connect-level-4',
      label: 'Connect your wallet to Level 4 sites without asking',
      help: 'When your first Web3 Score provider rates a site Level 4 and no provider warns about it, the site is given your Ethereum, Bitcoin and Nostr addresses when it first asks, with no question. Anything that moves value, signs or encrypts is still asked every time, and a site you switched off stays off. Turn it off and every site asks first.',
      keywords: ['wallet', 'connect', 'level 4', 'score', 'address', 'ethereum', 'bitcoin', 'nostr', 'automatic', 'prompt'],
      control: { type: 'toggle', key: 'wallet.connectAtLevel4' }
    },
    {
      id: 'web3-light-client',
      label: 'Verify .eth and .og names on this computer',
      help: 'Helios, the Ethereum light client, proves what a .eth or .og name points to before its page loads, so nobody has to be trusted to say. Turn it off and no .eth or .og name loads. A change applies at once.',
      keywords: ['ethereum', 'ens', 'eth', 'og', 'linagee', 'light client', 'helios', 'verify', 'names', 'ipfs'],
      control: { type: 'toggle', key: 'web3.lightClient', disabled: (state) => state.web3.status?.forcedOff === true }
    },
    {
      id: 'web3-forced-off',
      label: 'Switched off from outside',
      help: 'This run was started with Helios switched off, so the switch above cannot change it. The choice made there applies to a start without that.',
      keywords: ['environment', 'variable'],
      control: { type: 'info', text: () => 'Off for this run' },
      visible: (state) => state.web3.status?.forcedOff === true
    },
    {
      id: 'web3-eth-gateway',
      label: 'Open gateway addresses as names',
      help: "A gateway is a public website that shows a name's page at an address under its own domain, so the gateway decides what the page is. A name system Orivon ships, or one you added and accepted, can list the gateways it knows. With this on, Orivon opens the name itself instead, checked on this computer, and keeps the rest of the address. This applies to gateway pages opened in a tab and to what any page loads from such an address (images, scripts, stylesheets and requests), and not while the name cannot be loaded here. Frames are the one thing that keeps loading through the gateway, because a name's site refuses to be framed by another site. Sign-ins, wallet connections and data a site keeps under its gateway address stay there and are not seen at the name.",
      keywords: ['gateway', 'redirect', 'name', 'address', 'link'],
      control: { type: 'toggle', key: 'web3.ethGatewayRedirect' }
    },
    {
      id: 'web3-eth-servers',
      label: 'Ethereum servers',
      help: "Orivon's servers are the public Ethereum servers Orivon asks by default. With your own, yours are asked instead of Orivon's, and Orivon's are not tried when yours fail: a .eth or .og name waits until yours answer again, and the state of Helios below says which one broke. Every answer is still checked on this computer, so a server can stop a .eth site from loading but never make one show the wrong site. A server learns the names you open; an address with a key in it ties them to your account there, even through a tunnel. A server on this computer or your home network is reached directly, never through a tunnel. In a private window that runs through Nym, Orivon's servers are always used. A change applies at once.",
      keywords: ['ethereum', 'ens', 'eth', 'og', 'rpc', 'node', 'infura', 'alchemy', 'drpc', 'custom', 'own', 'server', 'servers', 'beacon', 'privacy', 'helios', 'light client'],
      control: { type: 'choice', key: 'web3.ethServers', locked: (state) => state.isHeld('web3.ethServers') }
    },
    {
      id: 'web3-eth-rpcs',
      label: 'Your Ethereum servers',
      help: 'Up to four addresses, asked in the order listed. An address on the internet starts with https://, like https://mainnet.infura.io/v3/your-key. For a node on this computer or your home network, type its address, like http://127.0.0.1:8545 or http://192.168.1.20:8545. A key in an address is hidden here, in the logs and in bug reports. Leave the list empty to keep asking Orivon\'s servers.',
      keywords: ['rpc', 'ethereum', 'node', 'infura', 'alchemy', 'drpc', 'custom', 'url', 'address', 'key', 'local', 'dappnode'],
      control: endpointListControl('web3.ethRpcs', { kind: 'execution', max: 4, placeholder: 'Add an address, like https://rpc.example.com/key', empty: "No address added: Orivon's Ethereum servers are asked.", label: 'Add an Ethereum server address', full: 'You can list up to 4 addresses' }),
      visible: (state) => state.value('web3.ethServers') === 'custom'
    },
    {
      id: 'web3-eth-beacon',
      label: 'Your beacon server',
      help: 'Optional. Helios starts from a recent checkpoint, which this server must be able to give. An address has no ? part. Leave it empty to keep asking Orivon\'s beacon server.',
      keywords: ['beacon', 'consensus', 'ethereum', 'node', 'custom', 'url', 'address', 'checkpoint'],
      control: endpointListControl('web3.ethBeacon', { kind: 'beacon', max: 1, placeholder: 'Add an address, like https://beacon.example.com', empty: "No address added: Orivon's beacon server is asked.", label: 'Add a beacon server address', full: 'Remove the address to add another' }),
      visible: (state) => state.value('web3.ethServers') === 'custom'
    },
    {
      id: 'web3-state',
      label: 'Helios',
      keywords: ['status', 'syncing', 'synced', 'state', 'light client', 'ethereum'],
      control: { type: 'info', text: (state) => state.web3.status === null ? '' : state.web3.status.view.summary }
    },
    {
      id: 'web3-load-order',
      label: 'Load sites from',
      help: "Orivon tries these sources in order and loads a site from the first that has it. The order, and what each source does (On, Ask or Off), is set in Integrations, under Loading. A change applies to the next page you open.",
      keywords: ['ipfs', 'swarm', 'https', 'http', 'gateways', 'order', 'source', 'record', 'contenthash', 'site owner default', 'priority', 'node', 'privacy', 'ipns', 'integrations', 'loading'],
      control: { type: 'action', label: 'Change in Integrations', shows: (state) => loadOrderSummary(state.web3.loadOrder), wrap: true, run: async (state) => { state.showSection('integrations', '/loading') } }
    },
    {
      id: 'web3-ipfs-lookup',
      label: 'Use a lookup service to find IPFS sites faster',
      help: 'Your node asks two lookup services, delegated-ipfs.dev and cid.contact, and the IPFS network at the same time, and uses whichever answers first. The services learn which sites you look up; what they find is still checked. Off, only the IPFS network is asked, which can be slower. A change applies at once.',
      keywords: ['ipfs', 'lookup', 'routing', 'delegated', 'privacy', 'dht', 'faster'],
      control: { type: 'toggle', key: 'web3.ipfsLookupService' },
      visible: (state) => ipfsNodeInUse(state.web3.loadOrder)
    },
    {
      id: 'web3-ipfs-node',
      label: 'Your IPFS node',
      keywords: ['ipfs', 'node', 'status'],
      visible: (state) => state.web3.status?.view.ipfsNode !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.ipfsNode?.summary ?? '' }
    },
    {
      id: 'web3-ipfs-relay',
      label: 'Relay for publishing your sites',
      help: 'A relay is optional. Visitors reach a site published here at this computer\'s own address once the router opens a port (Open a port for published sites); a relay you name is another way in, and the one way when the router cannot open a port. Visitors then see the relay\'s address instead of this computer\'s, and the relay sees this computer\'s address and every visitor\'s traffic, so it must not limit them. An address looks like /dns4/relay.example.org/tcp/443/p2p/12D3Koo..., ending in the relay\'s id. A change applies at once.',
      keywords: ['ipfs', 'relay', 'publish', 'announce', 'site', 'libp2p', 'circuit', 'network', 'node'],
      control: { type: 'text', key: 'web3.ipfsPublishRelay', placeholder: '/dns4/relay.example.org/tcp/443/p2p/12D3Koo...', problem: 'Write it as /dns4/<name>/tcp/<port>/p2p/<relay id>, with ip4 or ip6 and an address in place of dns4 and the name if you prefer. It must be a public address.' },
      visible: (state) => ipfsNodeInUse(state.web3.loadOrder)
    },
    {
      id: 'web3-ipfs-open-port',
      label: 'Open a port for published sites',
      help: 'Visitors fetch a site published from this computer by dialling it, so Orivon asks your router (UPnP or NAT-PMP) to forward one TCP port to this computer while a site is published. You already said yes to that when you published; this switch only lets you refuse. The port is removed from the router when publishing stops and when Orivon quits. Visitors and the network then see this computer\'s public internet address; a relay you name hides it from visitors. Off, only a relay you name can reach your sites. Nothing is asked while all of Orivon\'s traffic goes through the tunnel. A change applies at once.',
      keywords: ['ipfs', 'port', 'upnp', 'nat-pmp', 'router', 'publish', 'announce', 'site', 'forward', 'firewall', 'address', 'reach', 'visitors'],
      control: { type: 'toggle', key: 'web3.ipfsOpenPort' },
      visible: (state) => ipfsNodeInUse(state.web3.loadOrder)
    },
    {
      id: 'web3-ipfs-keep-announced',
      label: 'Keep published sites announced',
      help: "Orivon keeps its IPFS node running while Orivon runs, and announces and renews the sites you published so they stay reachable. It costs about 180 MiB received a day for one published site, mostly the hourly refresh of the node's list of peers; each more site adds a few MiB a day. Off, nothing is announced or renewed: published sites become unreachable and their names lapse within about two days. Nothing is deleted, and turning it on again resumes. A site is reachable only while Orivon is running, and with no secret store on this computer, a name lasts only until Orivon quits. Every site published from this browser is announced under one node identity, so they can be linked to each other. A change applies at once.",
      keywords: ['ipfs', 'publish', 'announce', 'renew', 'keep', 'reachable', 'background', 'bandwidth', 'data', 'cost', 'metered', 'site', 'node', 'name', 'ipns', 'relay'],
      control: { type: 'toggle', key: 'web3.ipfsKeepAnnounced' },
      visible: (state) => ipfsNodeInUse(state.web3.loadOrder)
    },
    {
      id: 'web3-swarm-enabled',
      label: 'Run a Swarm node on this computer',
      help: 'Swarm content loads only from a node Orivon runs here, which starts when a Swarm address is opened. Turn it off and a Swarm address says Swarm is off. A change applies at once.',
      keywords: ['swarm', 'bzz', 'node', 'bee', 'peers', 'network'],
      control: { type: 'toggle', key: 'web3.swarmNode' }
    },
    {
      id: 'web3-swarm-node',
      label: 'The Swarm node',
      help: 'Swarm content loads only from a node Orivon runs on this computer. It starts when a Swarm address is opened.',
      keywords: ['swarm', 'bzz', 'node', 'peers', 'bee'],
      visible: (state) => state.web3.status?.view.swarmNode !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.swarmNode?.summary ?? '' }
    },
    {
      id: 'web3-gnosis-state',
      label: 'The Gnosis Chain light client',
      help: 'It starts when a page or the Swarm node reads Gnosis Chain, and stops again when none does, because it asks a server every few seconds for as long as it runs.',
      keywords: ['gnosis', 'xdai', 'chain', 'light client', 'swarm', 'status', 'helios'],
      visible: (state) => state.web3.status?.view.gnosis !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.gnosis?.summary ?? '' }
    },
    {
      id: 'web3-gnosis-servers',
      label: 'Gnosis Chain servers',
      help: "Orivon's servers are the public Gnosis Chain servers Orivon asks by default. With your own, yours are asked instead of Orivon's, and Orivon's are not tried when yours fail: Swarm content waits until yours answer again, and the state of the light client above says which one broke. Every answer is still checked on this computer, so a server can stop a read from answering but never make it answer falsely. A server learns which accounts and contracts a page reads on Gnosis Chain, and the reads the Swarm node makes while it loads Swarm content; an address with a key in it ties them to your account there, even through a tunnel. A server on this computer or your home network is reached directly, never through a tunnel. In a private window that runs through Nym, Orivon's servers are always used. A change applies at once.",
      keywords: ['gnosis', 'xdai', 'rpc', 'node', 'custom', 'own', 'server', 'servers', 'beacon', 'swarm', 'privacy', 'light client'],
      control: { type: 'choice', key: 'web3.gnosisServers', locked: (state) => state.isHeld('web3.gnosisServers') }
    },
    {
      id: 'web3-gnosis-rpcs',
      label: 'Your Gnosis Chain servers',
      help: 'Up to four addresses, asked in the order listed. An address on the internet starts with https://, like https://rpc.gnosischain.com/your-key. For a node on this computer or your home network, type its address, like http://127.0.0.1:8545 or http://192.168.1.20:8545. A key in an address is hidden here, in the logs and in bug reports. Leave the list empty to keep asking Orivon\'s Gnosis Chain servers.',
      keywords: ['gnosis', 'xdai', 'rpc', 'node', 'custom', 'url', 'address', 'key', 'local', 'swarm'],
      control: endpointListControl('web3.gnosisRpcs', { kind: 'execution', max: 4, placeholder: 'Add an address, like https://rpc.example.com/key', empty: "No address added: Orivon's Gnosis Chain servers are asked.", label: 'Add a Gnosis Chain server address', full: 'You can list up to 4 addresses' }),
      visible: (state) => state.value('web3.gnosisServers') === 'custom'
    },
    {
      id: 'web3-gnosis-beacon',
      label: 'Your Gnosis Chain beacon server',
      help: 'Optional. The light client starts from a recent checkpoint, which this server must be able to give, and it is the only server asked for one. An address has no ? part. Leave it empty to keep asking Orivon\'s Gnosis Chain beacon servers.',
      keywords: ['gnosis', 'xdai', 'beacon', 'consensus', 'node', 'custom', 'url', 'address', 'checkpoint', 'swarm'],
      control: endpointListControl('web3.gnosisBeacon', { kind: 'beacon', max: 1, placeholder: 'Add an address, like https://beacon.example.com', empty: "No address added: Orivon's Gnosis Chain beacon servers are asked.", label: 'Add a Gnosis Chain beacon server address', full: 'Remove the address to add another' }),
      visible: (state) => state.value('web3.gnosisServers') === 'custom'
    },
    {
      id: 'web3-checkpoint',
      label: 'Where it started from',
      keywords: ['checkpoint', 'trust', 'age'],
      control: { type: 'info', text: (state) => state.web3.status?.view.checkpoint ?? '' }
    },
    {
      id: 'web3-about',
      label: 'What the servers learn',
      keywords: ['privacy', 'servers', 'lookup'],
      control: { type: 'info', text: (state) => state.web3.status?.view.about ?? '' }
    },
    {
      id: 'web3-servers',
      label: 'Servers it asks',
      help: 'Asked while it runs. Their answers are checked before use, except where the text above says otherwise.',
      keywords: ['servers', 'endpoints', 'rpc', 'gateway', 'beacon', 'dns', 'privacy'],
      control: { type: 'info', text: (state) => (state.web3.status?.view.endpoints ?? []).map((group) => `${group.label}: ${group.urls.join(', ')}`).join('\n') }
    }
  ]
}
