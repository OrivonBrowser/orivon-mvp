// The sentences the person reads about the node they named. Fixed text: nothing a node answers is ever put into one, and none repeats any part of
// the address or the token, because an address may hold a key.

import { OWN_NODE_BATCH_WORDS, OWN_NODE_PAGE_WORDS } from '../own-node-page-words.js'

/** How a check of the node ended, in the fixed words a report counts. */
export const CHECK_OUTCOMES = ['ok', 'unreachable', 'not-a-node', 'token', 'address'] as const
export type CheckOutcome = typeof CHECK_OUTCOMES[number]

export const HOME_HINT = 'To use a node on this computer or your home network, type its address as numbers, like http://127.0.0.1:1633 or http://192.168.1.20:1633.'

export const ADDRESS_WORDS = {
  'not-an-address': 'That is not an address. Start it with https://, or with http:// for a node on this computer or your home network.',
  scheme: 'An address starts with https://, or with http:// for a node on this computer or your home network.',
  credentials: 'Leave the user name and password out of the address. If your node is in restricted mode, paste its token in the token box.',
  query: 'Leave the ? part and the # part out of the address. If your node is in restricted mode, paste its token in the token box.',
  path: 'Type the address of the node without a path after the port, like http://192.168.1.20:1633. If your node is in restricted mode, paste its token in the token box: a key does not go in the address.',
  plain: 'Only a node on this computer or your home network is reached without https, because a token sent that way would cross the internet in the clear. Orivon cannot reach a node over https yet.',
  'not-reachable': `That is not an address on this computer, a home network or the internet. ${HOME_HINT}`,
  'inside-name': `That name is not a node on the internet. ${HOME_HINT}`
} as const

export type AddressRefusal = keyof typeof ADDRESS_WORDS

export const CHECK_WORDS: Readonly<Record<Exclude<CheckOutcome, 'ok'>, string>> = {
  unreachable: 'Nothing answered at that address. Check that your node is running and that the address and port are right.',
  'not-a-node': 'Something answered, but not as a Swarm node, so Orivon kept nothing. The address of a Bee node ends at its port, like http://127.0.0.1:1633.',
  token: 'Your node answered but asked for a token it did not get, or refused the one given. Paste the token of a node in restricted mode, or leave the box empty for a node that is not.',
  address: 'That address cannot be used. Check what it starts with.'
}

/** A check of an https address that got no answer: no request was made to it, so nothing is said of the node. */
export const NO_HTTPS_WORDS = 'Orivon cannot reach a node over https yet, so nothing was asked of it. A node on this computer or your home network works, at its http:// address.'

/**
 * What a request to the node that was in use says when it cannot be made, told to the site that asked: one line of at most 80 characters, which is all an integration's words may be.
 * The longer words the person reads about the same node, on the Swarm package page, are above.
 */
export const NODE_WORDS = {
  none: OWN_NODE_PAGE_WORDS.none,
  unreachable: OWN_NODE_PAGE_WORDS.unreachable,
  token: OWN_NODE_PAGE_WORDS.token,
  https: 'Orivon cannot reach a node over https yet. Nothing was sent to it.',
  notReady: OWN_NODE_PAGE_WORDS.notReady,
  browserNodeOnly: "This needs Orivon's own node: choose it in the Swarm package. Nothing was sent.",
  noStorage: OWN_NODE_PAGE_WORDS.noStorage,
  noBatch: OWN_NODE_BATCH_WORDS['no-batch'],
  notAgain: 'Your Swarm node answered, but not as asked, so Orivon did not accept it.',
  tokenRead: "Try again in a moment: Orivon could not read your node's token just now."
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
