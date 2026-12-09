// The sentences the person reads about the node they named. Fixed text: nothing a node answers is ever put into one, and none repeats any part of
// the address or the token, because an address may hold a key.

/** How a check of the node ended, in the fixed words a report counts. */
export const CHECK_OUTCOMES = ['ok', 'unreachable', 'not-a-node', 'token', 'address', 'inside', 'unjudged'] as const
export type CheckOutcome = typeof CHECK_OUTCOMES[number]

/** Why a request by a name was not made or its answer not read, for where the name connects: a fixed word, never an address. */
export const CANCEL_KINDS = ['connected-inside', 'unobserved', 'proxy'] as const
export type CancelKind = typeof CANCEL_KINDS[number]

export const HOME_HINT = 'To use a node on this computer or your home network, type its address as numbers, like http://127.0.0.1:1633 or http://192.168.1.20:1633.'

export const ADDRESS_WORDS = {
  'not-an-address': 'That is not an address. Start it with https://, or with http:// for a node on this computer or your home network.',
  scheme: 'An address starts with https://, or with http:// for a node on this computer or your home network.',
  credentials: 'Leave the user name and password out of the address. If your node is in restricted mode, paste its token in the token box.',
  query: 'Leave the ? part and the # part out of the address. If your node is in restricted mode, paste its token in the token box.',
  path: 'Type the address of the node without a path after the port, like http://192.168.1.20:1633. If your node is in restricted mode, paste its token in the token box: a key does not go in the address.',
  plain: 'Only a node on this computer or your home network is reached without https, because a token sent that way would cross the internet in the clear. Use an https:// address.',
  'not-reachable': `That is not an address on this computer, a home network or the internet. ${HOME_HINT}`,
  'inside-name': `That name is not a node on the internet. ${HOME_HINT}`
} as const

export type AddressRefusal = keyof typeof ADDRESS_WORDS

export const CHECK_WORDS: Readonly<Record<Exclude<CheckOutcome, 'ok'>, string>> = {
  unreachable: 'Nothing answered at that address. Check that your node is running and that the address and port are right.',
  'not-a-node': 'Something answered, but not as a Swarm node, so Orivon kept nothing. The address of a Bee node ends at its port, like http://127.0.0.1:1633.',
  token: 'Your node answered but asked for a token it did not get, or refused the one given. Paste the token of a node in restricted mode, or leave the box empty for a node that is not.',
  address: 'That address cannot be used. Check what it starts with.',
  inside: 'That name leads to an address on this computer or a home network, which a name is never trusted to do. Type the address as numbers instead.',
  unjudged: 'Orivon could not tell where the connection to that name went, so it threw the answer away and kept nothing. Try again in a moment.'
}

/** What a request to the node that was in use says when it cannot be made. */
export const NODE_WORDS = {
  none: 'No node of yours is named on the Swarm package page, so nothing was sent. Name one there, or choose Orivon\'s own node.',
  unreachable: 'Orivon could not reach your Swarm node. Check that it is running and that its address on the Swarm package page is right. Nothing was sent to any other node.',
  token: 'Your Swarm node refused the token, or asks for one. Paste a token on the Swarm package page. Nothing was sent to any other node.',
  notReady: 'Your Swarm node is not ready yet: it is still finding peers or syncing. Try again in a moment. Nothing was sent to any other node.',
  inside: 'The name of your Swarm node now leads to an address on this computer or a home network, so nothing was sent. Type its address as numbers on the Swarm package page.',
  connectedInside: 'The name of your Swarm node connected to an address on this computer or a home network, so its answer was thrown away unread. Type the node\'s address as numbers on the Swarm package page.',
  unobserved: 'Orivon could not tell where the connection to the name of your Swarm node went, so its answer was thrown away unread. Try again in a moment.',
  proxy: 'The proxy your system uses for the name of your Swarm node is on this computer or a home network, so nothing was sent. Type the node\'s address as numbers on the Swarm package page.',
  browserNodeOnly: 'This call goes through Orivon\'s own Swarm node for now, and you chose a node of your own, so nothing was sent. Choose Orivon\'s own node on the Swarm package page to make it. An upload made with the newest Swarm code does go through your node.',
  noStorage: 'Your Swarm node did not list its storage. Check that it is running and that the token is right, then try again.',
  noBatch: 'Your Swarm node has no usable postage batch for this. Buy one on your node (for example with swarm-cli stamp buy), wait for it to be usable, then publish again. Orivon does not pay for your node\'s storage.',
  notAgain: 'Your Swarm node answered, but what it holds under that reference is not the folder that was sent, so Orivon did not accept it.'
} as const

/** What a token box holds that is not a token. */
export const TOKEN_FORM_WORDS = 'That is not a token. A token is letters, digits and the signs - . _ ~ + / = with no spaces. Paste it as the node gave it.'

/** Why a node that answered well was still not kept. */
export const KEEP_WORDS = {
  token: 'Your node answered, but its token could not be stored on this computer, so nothing was changed.',
  setting: 'Your node answered, but the setting could not be saved on this computer, so nothing was changed.',
  nothing: 'No node of yours is named, so there is nothing to choose.'
} as const

export const STATE_WORDS = {
  empty: 'No node of yours is named. Orivon\'s own node publishes.',
  kept: 'Your node answered as a Swarm node.',
  keptUnchecked: 'Your node is named. It has not been asked since Orivon started.',
  checking: 'Asking the node…'
} as const
