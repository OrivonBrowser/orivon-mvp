// The words of the package's own page: the heading, the three settings of the node and what each says it does. The same words the browser's Settings used while the settings were its own.

export const GUI_TITLE = 'Your IPFS node'
export const GUI_INTRO = "These settings are kept by this package, not by the browser's own settings."

export const LOOKUP_LABEL = 'Use a lookup service to find IPFS sites faster'
export const LOOKUP_HELP = 'Your node asks two lookup services, delegated-ipfs.dev and cid.contact, and the IPFS network at the same time, and uses whichever answers first. The services learn which sites you look up; what they find is still checked. Off, only the IPFS network is asked, which can be slower. A change applies at once.'

/** The servers the package asks besides the node, by host: where an address goes is the package's to say, so its page names them. */
export const serversWords = (gateways: readonly string[], nameServices: readonly string[]): string =>
  `Public gateways, asked only for a site you load through them: ${gateways.join(', ')}. IPNS name services, asked for a name's record after the gateways have none, and after the node has none only while "${LOOKUP_LABEL}" is on: ${nameServices.join(', ')}.`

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

export const PINNING_TITLE = 'Pinning service'
export const PINNING_INTRO = 'A pinning service keeps a copy of a site you published, so it stays reachable while this computer is off. You choose it, and you pay it. Orivon asks it nothing until you connect one.'
export const PINNING_HELP = "After you say yes to publishing a folder and it is announced, Orivon asks this service to fetch it from this computer and keep it. The service then holds a copy of everything in that folder, for as long as you pay it and do not delete the site. Orivon sends it the folder's content id, the address to fetch from and the token, which goes only to the service's own address. This computer must stay on, and the relay you set must not limit the connection, until the site shows as kept."
export const PINNING_EXAMPLES = 'Any service that speaks the IPFS Pinning Service API works: the address is the one its documentation names, and the token is one you make in its dashboard. Pinata (https://api.pinata.cloud/psa) and Filebase (https://api.filebase.io/v1/ipfs) are two that do, and you can run your own. Orivon does not choose one for you or recommend one.'
export const PINNING_URL_LABEL = 'Service address'
export const PINNING_URL_PLACEHOLDER = 'https://api.example.com/psa'
export const PINNING_GATEWAY_LABEL = 'Gateway address, if the service has one'
export const PINNING_GATEWAY_PLACEHOLDER = 'https://gateway.example.com'
export const PINNING_TOKEN_LABEL = 'Access token'
export const PINNING_TOKEN_PLACEHOLDER = 'The token you made at the service'
export const PINNING_CONNECT = 'Connect'
export const PINNING_FORGET = 'Forget this service'
export const PINNING_CHECKING_BUTTON = 'Checking…'
export const PINNING_ASKING = 'Asking the service whether it takes the token…'
export const PINNING_FORGET_HELP = 'Forgetting the service does not remove what it holds. Delete a site first if you want its copy released.'
export const PINNING_KEPT_SEALED = "The token is kept in this computer's system keyring."
export const PINNING_KEPT_UNTIL_QUIT = 'The token is kept until Orivon is closed, since this computer has no system keyring to keep it in.'
export const connectedTo = (host: string): string => `Connected to ${host}`
export const gatewayOf = (host: string): string => `Its gateway, used to check a folder is served: ${host}`
/** What the page says when the browser did not let it set the pinning service up, and when the service's own page did not answer. */
export const PINNING_NOT_ALLOWED = 'The browser did not let this page set up the pinning service. Allow it under this package in Integrations, then open this page again.'
export const PINNING_NOT_USED = 'This version of the package does not use a pinning service, so this page cannot set one up. Update the package in Integrations, then open this page again.'
export const PINNING_SILENT = 'The pinning service could not be reached just now. Open this page again in a moment.'
