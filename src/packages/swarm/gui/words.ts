// The words of the package's own page: its rows' labels and help, and what it says for what the node's page tells it.

import { BEE_DEFAULT_API_PORT, SWARM_API_PORT } from '../integration/declaration.js'

export const GUI_TITLE = 'Swarm storage'
export const GUI_INTRO = "A site published to Swarm is kept on storage that someone paid for. This browser's own Swarm node buys none: it holds only what was bought on it before, and a site can be published through a Swarm node of your own instead."

export const STORAGE_LABEL = 'Your storage'
export const STORAGE_HELP = "The node's state and what it holds: how much a batch can take, how full it is and how long it lasts. Space is counted by the fullest part of a batch, so one holds less than its size says before it is full."
export const UPLOADS_LABEL = 'Publishing to Swarm'
export const UPLOADS_HELP = 'The sites being uploaded now and those that just finished. A big upload can go on for minutes: it is shown as waiting when the node has used the credit its peers give and waits for it to come back, and it is not given up before 15 minutes.'
export const OWN_LABEL = 'Publish through a node of your own'
export const OWN_HELP = `If you run a Swarm node (Bee) yourself, name its address here and choose it: a site published from this browser is then uploaded through your node and paid for with the storage you bought on it, and not through the browser's own node. The browser still holds every feed key and signs every feed update. Buying and topping up storage is done on your node. A node on this computer or your home network is asked directly, never through a tunnel; any other address goes by your route. The browser asks the node whether it is a Swarm node before it keeps the address. On this computer, Orivon's own node answers on port ${String(SWARM_API_PORT)}, so a Bee of yours at its default port, ${String(BEE_DEFAULT_API_PORT)}, is yours alone.`
export const LIMIT_LABEL = 'How much can be uploaded'
export const LIMIT_HELP = 'The node pays the peers it sends to with the free credit they give it, and has no chequebook of its own to pay with beyond it. A site of a few megabytes is within that. A very large upload (tens of megabytes at once and more) may stall until the credit comes back.'

export const CHECKING = 'Checking…'
/** What the page says when the node's page does not answer, and what an action says when it got no answer. */
export const NODE_SILENT = "The Swarm node's page did not answer. Try again in a moment."

export const NODE_WORDS = {
  off: 'The Swarm node is not running.',
  starting: 'The Swarm node is starting and finding peers.',
  ready: 'The Swarm node is running.',
  failed: 'The Swarm node could not start.'
} as const

export const CHECK_AGAIN = 'Check again'
export const NO_STORAGE = 'The node holds no storage.'
export const LIST_NEEDS_NODE = 'The list needs the Swarm node to be running.'
/** What the storage row says while the person's own node publishes: the list is that node's, and the browser's own node is not asked. */
export const OWN_LISTED = 'The storage of your own node:'
export const OWN_NONE_NAMED = 'You chose a node of your own, but named none, so there is no storage to list.'
export const OWN_NO_STORAGE = 'Your node lists no storage, or did not answer.'
/** What the storage row says before the person has asked their node: it is not asked by opening the page. */
export const OWN_NOT_ASKED = 'Your node is asked for its storage when you press Check again.'

export const UPLOAD_STATE = { sending: 'Uploading', paused: 'Waiting', done: 'Published', failed: 'Not published' } as const
export const UPLOAD_SITE = 'A folder'

export const OWN_ADDRESS_LABEL = 'Address of your node'
export const OWN_ADDRESS_HINT = 'For a node on this computer or your home network, type the address as numbers, like http://192.168.1.20:1633. Any other address starts with https://.'
export const OWN_ADDRESS_PLACEHOLDER = 'http://127.0.0.1:1633'
export const OWN_TOKEN_LABEL = 'Token'
export const OWN_TOKEN_ARIA = 'Token of the node, only if it is in restricted mode'
export const OWN_TOKEN_NONE = 'Only for a node in restricted mode. It is sealed on this computer and sent to the node alone.'
export const OWN_TOKEN_KEPT = 'A token is kept for this node and is not shown again. Leave the box empty to keep it.'
export const OWN_TOKEN_THIS_RUN = ' It lasts until Orivon closes, because this computer has no keyring to seal it with.'
export const OWN_CHECK = 'Check and keep'
export const OWN_ASKING = 'Asking…'
export const OWN_FORGET = 'Forget this node'
export const OWN_LEAD = 'Publish through'
export const OWN_WHICH = 'Which node publishes'
export const OWN_BUILTIN = "Orivon's own node"
export const OWN_OWN = 'Your node'
