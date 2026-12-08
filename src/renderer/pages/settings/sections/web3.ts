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
      id: 'web3-eth-gateway',
      label: 'Open gateway addresses as names',
      help: "A gateway is a public website that shows a name's page at an address under its own domain, so the gateway decides what the page is. A name system Orivon ships, or one you added and accepted, can list the gateways it knows. With this on, Orivon opens the name itself instead, checked on this computer, and keeps the rest of the address. This applies to gateway pages opened in a tab and to what any page loads from such an address (images, scripts, stylesheets and requests), and not while the name cannot be loaded here. Frames are the one thing that keeps loading through the gateway, because a name's site refuses to be framed by another site. Sign-ins, wallet connections and data a site keeps under its gateway address stay there and are not seen at the name.",
      keywords: ['gateway', 'redirect', 'name', 'address', 'link'],
      control: { type: 'toggle', key: 'web3.ethGatewayRedirect' }
    },
    {
      id: 'web3-load-order',
      label: 'Load sites from',
      help: "Orivon tries these sources in order and loads a site from the first that has it. The order, and what each source does (On, Ask or Off), is set in Integrations, under Loading. A change applies to the next page you open.",
      keywords: ['ipfs', 'swarm', 'https', 'http', 'gateways', 'order', 'source', 'record', 'contenthash', 'site owner default', 'priority', 'node', 'privacy', 'ipns', 'integrations', 'loading'],
      control: { type: 'action', label: 'Change in Integrations', shows: (state) => loadOrderSummary(state.web3.loadOrder), wrap: true, run: async (state) => { state.showSection('integrations', '/loading') } }
    },
    {
      id: 'web3-ipfs-node',
      label: 'Your IPFS node',
      keywords: ['ipfs', 'node', 'status'],
      visible: (state) => state.web3.status?.view.ipfsNode !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.ipfsNode?.summary ?? '' }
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
      id: 'web3-swarm-node',
      label: 'The Swarm node',
      help: 'Swarm content loads only from a node Orivon runs on this computer. It starts when a Swarm address is opened. Its Swarm row in Integrations, under Loading, switches it on and off, and so does the Swarm switch in Available networks.',
      keywords: ['swarm', 'bzz', 'node', 'peers', 'bee'],
      visible: (state) => state.web3.status?.view.swarmNode !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.swarmNode?.summary ?? '' }
    },
    {
      id: 'web3-gnosis-state',
      label: 'The Gnosis Chain light client',
      help: 'It starts when a page or the Swarm node reads Gnosis Chain, and stops again when none does, because it asks a server every few seconds for as long as it runs.',
      keywords: ['gnosis', 'xdai', 'chain', 'light client', 'swarm', 'status'],
      visible: (state) => state.web3.status?.view.gnosis !== undefined,
      control: { type: 'info', text: (state) => state.web3.status?.view.gnosis?.summary ?? '' }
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
