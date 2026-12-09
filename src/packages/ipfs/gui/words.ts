// The words of the package's own page: the heading, the three settings of the node and what each says it does. The same words the browser's Settings used while the settings were its own.

export const GUI_TITLE = 'Your IPFS node'
export const GUI_INTRO = "These settings are kept by this package, not by the browser's own settings."

export const LOOKUP_LABEL = 'Use a lookup service to find IPFS sites faster'
export const LOOKUP_HELP = 'Your node asks two lookup services, delegated-ipfs.dev and cid.contact, and the IPFS network at the same time, and uses whichever answers first. The services learn which sites you look up; what they find is still checked. Off, only the IPFS network is asked, which can be slower. A change applies at once.'

export const RELAY_LABEL = 'Relay for publishing your sites'
export const RELAY_HELP = 'A relay is optional. Visitors reach a site published here at this computer\'s own address once the router opens a port (the router permission on this page, which you can take back); a relay you name is another way in, and the one way when the router cannot open a port. Visitors then see the relay\'s address instead of this computer\'s, and the relay sees this computer\'s address and every visitor\'s traffic, so it must not limit them. An address looks like /dns4/relay.example.org/tcp/443/p2p/12D3Koo..., ending in the relay\'s id. A change applies at once.'
export const RELAY_PLACEHOLDER = '/dns4/relay.example.org/tcp/443/p2p/12D3Koo...'
export const RELAY_PROBLEM = 'Write it as /dns4/<name>/tcp/<port>/p2p/<relay id>, with ip4 or ip6 and an address in place of dns4 and the name if you prefer. It must be a public address.'

export const ANNOUNCE_LABEL = 'Keep published sites announced'
export const ANNOUNCE_HELP = "Orivon keeps its IPFS node running while Orivon runs, and announces and renews the sites you published so they stay reachable. It costs about 180 MiB received a day for one published site, mostly the hourly refresh of the node's list of peers; each more site adds a few MiB a day. Off, nothing is announced or renewed: published sites become unreachable and their names lapse within about two days. Nothing is deleted, and turning it on again resumes. A site is reachable only while Orivon is running, and with no secret store on this computer, a name lasts only until Orivon quits. Every site published from this browser is announced under one node identity, so they can be linked to each other. A change applies at once."

/** What the page says while the node has not answered, and when it does not. */
export const CHECKING = 'Checking…'
export const NODE_SILENT = "The node is not running, so its settings cannot be read or changed now. Turn the node on in Integrations, then open this page again."
/** What the page says when the node refused a change without a reason it can word. */
export const NOT_TAKEN = 'The node did not take it.'
